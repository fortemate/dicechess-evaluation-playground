<!-- SPDX-FileCopyrightText: 2026 Jegors Čemisovs -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { Chessground } from '@lichess-org/chessground';
	import type { Api } from '@lichess-org/chessground/api';
	import type { Key } from '@lichess-org/chessground/types';
	import type { Preview } from '#lib/turn/worker.js';
	import type { TurnResponse, TurnRequest } from '#lib/contracts/turn.js';

	let { fen }: { fen: string } = $props();
	const names: Record<string, string> = {
		P: 'Pawn',
		N: 'Knight',
		B: 'Bishop',
		R: 'Rook',
		Q: 'Queen',
		K: 'King',
	};
	let dice = $state(['N', 'P', 'K']);
	let roll = $derived(dice.join(''));
	let fields = $derived(fen.split(' '));
	let color = $derived(fields[1] === 'w' ? ('white' as const) : ('black' as const));
	let root = $derived(
		fen +
			(fields.length === 4 ? ' 0 1' : '') +
			' ' +
			(color === 'white' ? roll : roll.toLowerCase()),
	);
	let board: HTMLDivElement;
	let api: Api;
	let worker: Worker;
	let preview = $state<Preview>();
	let moves = $state<string[]>([]);
	let draft = $state('');
	let error = $state('');
	let busy = $state(true);
	let pending = $state(false);
	let promotions = $state<string[]>([]);
	let review = $state<TurnResponse>();
	let chosen = $state(0);
	let controller: AbortController | undefined;
	let flipped = $state(false);
	let line = $derived(review?.rows[chosen]?.moves ?? []);
	let unable = $derived(
		fields[0].split('K').length !== 2 || fields[0].split('k').length !== 2
			? 'Set exactly one king per side in the position editor.'
			: Number(fields[4]) >= 97
				? 'Too close to the draw boundary for a static review.'
				: '',
	);

	function syncBoard() {
		const next = preview?.allowed ?? [];
		const dests = new SvelteMap<Key, Key[]>();
		for (const uci of next) {
			const from = uci.slice(0, 2) as Key,
				to = uci.slice(2, 4) as Key;
			dests.set(from, [...new Set([...(dests.get(from) ?? []), to])]);
		}
		const last = moves.at(-1);
		api.set({
			fen: (preview?.fen ?? fen).split(' ')[0],
			orientation: flipped ? 'black' : 'white',
			turnColor: color,
			lastMove: last ? [last.slice(0, 2) as Key, last.slice(2, 4) as Key] : undefined,
			movable: {
				color: busy || review || promotions.length ? undefined : color,
				free: false,
				dests,
				rookCastle: false,
			},
		});
	}
	function walk(path: string[]) {
		error = '';
		promotions = [];
		busy = true;
		syncBoard();
		worker.onmessage = ({ data }: MessageEvent<Preview | null>) => {
			busy = false;
			if (!data) error = 'This sequence is not legal for the starting position and roll.';
			else {
				moves = path;
				draft = path.join(' ');
				preview = data;
			}
			syncBoard();
		};
		worker.postMessage({ root, moves: [...path] });
	}
	function reset() {
		controller?.abort();
		controller = undefined;
		pending = false;
		chosen = 0;
		review = undefined;
		preview = undefined;
		moves = [];
		draft = '';
		walk([]);
	}
	function play(from: Key, to: Key) {
		if (busy || review || !preview) return;
		const matches = preview.allowed.filter((m) => m.startsWith(from + to));
		if (matches.length === 1) walk([...moves, matches[0]]);
		else {
			promotions = matches;
			syncBoard();
		}
	}
	onMount(() => {
		api = Chessground(board, {
			fen: fields[0],
			coordinates: true,
			disableContextMenu: true,
			autoCastle: false,
			movable: { free: false, events: { after: play } },
			premovable: { enabled: false },
			drawable: { enabled: false },
			animation: { enabled: false },
		});
		if (!unable) {
			worker = new Worker(new URL('../turn/worker.ts', import.meta.url), { type: 'module' });
			worker.onerror = () => {
				error = 'Could not load the rules engine. Reopen turn analysis.';
				busy = false;
				preview = undefined;
			};
			reset();
		}
		return () => {
			controller?.abort();
			worker?.terminate();
			api.destroy();
		};
	});
	function replay(i: number) {
		chosen = i;
		walk(review!.rows[i].moves);
	}
	async function analyze() {
		if (!preview?.complete || pending || busy || draft !== moves.join(' ')) return;
		const request: TurnRequest = {
			ruleset: 'standard-dicechess-v1',
			fen,
			dice: roll,
			playedMoves: [...moves],
			profiles: ['standard-kcp'],
		};
		const active = new AbortController();
		controller = active;
		pending = true;
		error = '';
		try {
			const response = await fetch('/api/analysis/turn', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(request),
				signal: active.signal,
			});
			const result = await response.json();
			if (controller !== active) return;
			if (!response.ok) {
				error = result.error ?? 'Review unavailable.';
				return;
			}
			review = result;
			syncBoard();
		} catch {
			if (controller === active) error = 'Could not obtain a review. Try again.';
		} finally {
			if (controller === active) pending = false;
		}
	}
</script>

<section class="turn" aria-label="Turn analysis">
	<div class="visual">
		<div class="line">
			<strong>
				{color === 'white' ? 'White' : 'Black'} · {review
					? 'Replay'
					: preview?.complete
						? 'Turn complete'
						: 'To move'}
			</strong><button
				type="button"
				onclick={() => {
					flipped = !flipped;
					syncBoard();
				}}
			>
				Flip board
			</button>
		</div>
		<div class="board" bind:this={board} aria-hidden="true"></div>
		<div class="line">
			<span>{moves.join(' · ') || 'Before turn'}</span>
			{#if review && line.length}
				<div class="line">
					<button type="button" disabled={busy || !moves.length} onclick={() => walk([])}>
						Before
					</button>
					<button
						type="button"
						aria-label="Previous step"
						disabled={busy || !moves.length}
						onclick={() => walk(moves.slice(0, -1))}
					>
						←
					</button>
					<span>{moves.length}/{line.length}</span>
					<button
						type="button"
						aria-label="Next step"
						disabled={busy || moves.length === line.length}
						onclick={() => walk(line.slice(0, moves.length + 1))}
					>
						→
					</button>
					<button
						type="button"
						disabled={busy || moves.length === line.length}
						onclick={() => walk(line)}
					>
						After
					</button>
				</div>
			{/if}
		</div>
		<details>
			<summary>Position details</summary>
			<p>Start · {fen}</p>
			<p>Board · {preview?.fen ?? fen}</p>
		</details>
	</div>
	<div class="panel">
		<div class="line">
			<h2>{review ? 'Turn review' : 'Play a turn'}</h2>
			<strong class="accent">{roll}</strong>
		</div>
		{#if unable}<p role="alert">{unable}</p>
		{:else if review}
			<p>{review.pathsEvaluated} legal paths · {review.positionsEvaluated} distinct outcomes</p>
			{#if review.decision === 'pass'}<strong>Forced pass · no decision to rank</strong>
			{:else}
				{#if review.decision === 'forced'}<strong>Only one legal outcome</strong>{/if}
				<p>Static KCP score for {color}. Gap to the leader in percentage points.</p>
				<div class="row heading">
					<span>Turn</span><span>Rank</span><span>Score</span><span>Gap</span>
				</div>
				{#each review.rows as item, i (item.moves.join(' '))}
					<button
						type="button"
						class="row"
						aria-pressed={i === chosen}
						disabled={busy}
						onclick={() => replay(i)}
					>
						<span>
							<b>{item.played ? 'Played' : item.rank === 1 ? 'Leader' : 'Alternative'}</b><br
							/>{item.moves.join(' ')}
						</span>
						<span>#{item.rank}</span><span>{(100 * item.score).toFixed(2)}%</span><span>
							{item.gapPP.toFixed(2)}
						</span>
					</button>
				{/each}
			{/if}
			<details>
				<summary>Model · {review.provenance.modelId}</summary>
				<p>
					{review.provenance.evaluationProfile} · {review.provenance.algorithm} · engine {review
						.provenance.engineVersion}
				</p>
				<p>SHA-256 · {review.provenance.modelSha256}</p>
			</details>
			<button type="button" class="primary" disabled={busy} onclick={reset}>Try again</button>
		{:else}
			<p>
				Choose the roll, then play on the board or enter UCI moves. Analysis starts only on request.
			</p>
			{#if fields.length === 4}<p>Move counters unknown · assuming 0 1.</p>{/if}
			<div class="dice">
				{#each dice as face, i (i)}
					<label>
						Die {i + 1}
						<select
							value={face}
							disabled={busy}
							onchange={(event) => {
								dice[i] = event.currentTarget.value;
								reset();
							}}
						>
							{#each Object.entries(names) as [code, name] (code)}<option value={code}>
									{name}
								</option>{/each}
						</select>
					</label>
				{/each}
			</div>
			<div aria-live="polite">
				{#if busy}Checking legal moves…
				{:else if preview?.complete}<strong>
						{moves.length ? 'Turn complete' : 'Forced pass'}
					</strong>
				{:else if preview}Playable dice · {preview.playable}{/if}
			</div>
			{#if promotions.length}
				<div class="line">
					Promote to
					{#each promotions as promo (promo)}<button
							type="button"
							onclick={() => walk([...moves, promo])}
						>
							{names[promo[4].toUpperCase()]}
						</button>{/each}
				</div>
			{/if}
			<form
				onsubmit={(event) => {
					event.preventDefault();
					walk(draft.trim().toLowerCase().split(/\s+/).filter(Boolean));
				}}
			>
				<label>
					Moves in UCI<input
						bind:value={draft}
						placeholder="e2e4 g1f3 e1e2"
						maxlength="24"
						disabled={busy || pending}
					/>
				</label>
				<button type="submit" disabled={busy || pending}>Apply</button>
			</form>
			<div class="line">
				<button
					type="button"
					disabled={busy || !moves.length || pending}
					onclick={() => walk(moves.slice(0, -1))}
				>
					Undo
				</button>
				<button type="button" disabled={busy} onclick={reset}>
					{pending ? 'Cancel' : 'Reset turn'}
				</button>
			</div>
			<button
				class="primary"
				type="button"
				disabled={busy || pending || !preview?.complete || draft !== moves.join(' ')}
				onclick={analyze}
			>
				{pending ? 'Analyzing…' : 'Analyze turn'}
			</button>
		{/if}
		{#if error}<p role="alert">{error}</p>{/if}
	</div>
</section>

<style>
	.turn {
		display: grid;
		grid-template-columns: minmax(0, min(57vw, 72vh, 43rem)) minmax(0, 26rem);
		gap: 1.5rem;
		align-items: start;
	}
	.visual,
	.panel {
		display: grid;
		gap: 0.8rem;
		min-width: 0;
	}
	.board {
		width: 100%;
		aspect-ratio: 1;
		border-radius: 0.5rem;
		overflow: hidden;
	}
	.panel {
		padding: 1.1rem;
		background: #111c30;
		border: 1px solid #293953;
		border-radius: 1rem;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}
	h2 {
		font-size: 1.25rem;
		font-weight: 650;
	}
	p,
	details,
	label,
	.heading {
		font-size: 0.85rem;
		color: #bac9dc;
		overflow-wrap: anywhere;
	}
	summary,
	.accent,
	b {
		color: #93c5fd;
	}
	summary,
	button,
	select {
		cursor: pointer;
	}
	button,
	input,
	select {
		min-height: 2.6rem;
		border: 1px solid #3b506c;
		border-radius: 0.55rem;
		padding: 0.45rem 0.68rem;
		background: #132540;
		font-size: 0.88rem;
		color: #eef6ff;
	}
	button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.primary {
		background: #2363d3;
		font-weight: 650;
	}
	button:enabled:hover {
		background: #1b365b;
	}
	button[aria-pressed='true'] {
		border-color: #93c5fd;
		background: #254779;
	}
	button[aria-pressed='true'] {
		box-shadow: inset 3px 0 #93c5fd;
	}
	.dice {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.45rem;
	}
	label {
		display: grid;
		gap: 0.28rem;
		min-width: 0;
	}
	select,
	input {
		width: 100%;
		background: #0b1528;
		min-width: 0;
	}
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: end;
		gap: 0.5rem;
	}
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 2.4rem 4rem 3rem;
		gap: 0.25rem;
		text-align: right;
		align-items: center;
		font-size: 0.8rem;
		font-variant-numeric: tabular-nums;
		padding: 0.45rem;
	}
	.row span:first-child {
		text-align: left;
	}
	[role='alert'] {
		color: #ffb6ac;
	}
	@media (max-width: 850px) {
		.turn {
			grid-template-columns: minmax(0, 34rem);
			gap: 0.8rem;
		}
		.panel {
			padding: 0.75rem;
		}
		.row {
			font-size: 0.76rem;
			grid-template-columns: minmax(0, 1fr) 2rem 3.6rem 2.5rem;
		}
	}
</style>

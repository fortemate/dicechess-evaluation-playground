<!-- SPDX-FileCopyrightText: 2026 Jegors Čemisovs -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { Chessground } from '@lichess-org/chessground';
	import type { Api } from '@lichess-org/chessground/api';
	import type { Key } from '@lichess-org/chessground/types';
	import type { Preview } from '#lib/turn/worker.js';
	import type { Comparison, ComparisonRequest, ModelPin } from '$lib/contracts/comparison.js';
	import ComparisonPanel from '$lib/components/ComparisonPanel.svelte';

	let { fen, deepEnabled }: { fen: string; deepEnabled: boolean } = $props();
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
	let review = $state<Comparison>();
	let previous = $state<Comparison>();
	const selectionKey = 'turn-analysis.models';
	let models = $state<ModelPin[]>([]);
	let selected = $state<string[]>([]);
	let discovery = $state<'loading' | 'ready' | 'failed'>('loading');
	const discoveryController = new AbortController();
	async function loadModels() {
		discovery = 'loading';
		selected = [];
		try {
			const response = await fetch('/api/analysis/profiles', {
				signal: discoveryController.signal,
			});
			if (!response.ok) throw new Error();
			const available: ModelPin[] = await response.json();
			models = available.sort(
				(a, b) => Number(b.id === 'falcon-static-v2') - Number(a.id === 'falcon-static-v2'),
			);
			const ids = models.map((m) => m.id);
			selected = ids;
			try {
				const saved = localStorage.getItem(selectionKey)?.split(',');
				const restored = ids.filter((id) => saved?.includes(id));
				if (restored.length) selected = restored;
			} catch {
				// Storage may be disabled in a private window.
			}
			discovery = 'ready';
		} catch {
			discovery = 'failed';
		}
	}
	function rememberModels() {
		// Svelte updates the checkbox binding after the change handler.
		queueMicrotask(() => {
			try {
				if (selected.length) localStorage.setItem(selectionKey, selected.join(','));
				else localStorage.removeItem(selectionKey);
			} catch {
				// Continue with the in-memory selection.
			}
		});
		changeModels();
	}
	function changeModels() {
		controller?.abort();
		controller = undefined;
		pending = false;
		error = '';
		if (review) {
			const path = review.rows[0]?.moves ?? [];
			review = undefined;
			chosen = 0;
			walk(path);
		}
	}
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
			void loadModels();
		}
		return () => {
			controller?.abort();
			discoveryController.abort();
			worker?.terminate();
			api.destroy();
		};
	});
	function replay(i: number) {
		chosen = i;
		walk(review!.rows[i].moves);
	}
	async function analyze(retry = false) {
		if (
			pending ||
			busy ||
			!selected.length ||
			(!retry && (!preview?.complete || draft !== moves.join(' ')))
		)
			return;
		const request: ComparisonRequest = {
			ruleset: 'standard-dicechess-v1',
			fen,
			dice: roll,
			playedMoves: retry ? [...review!.rows[0].moves] : [...moves],
			profiles: models.filter((m) => selected.includes(m.id)),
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
				error =
					(result.error ?? 'Review unavailable.') +
					(result.correlationId ? ' · ' + result.correlationId : '');
				if (result.code === 'INVALID_PROFILE') {
					changeModels();
					error = 'Model versions changed. Check the selection and submit again.';
					void loadModels();
				}
				return;
			}
			review = result;
			chosen = 0;
			if (retry) walk(request.playedMoves);
			else syncBoard();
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
		{#if !unable}
			{#if discovery === 'failed'}<button type="button" onclick={loadModels}>
					Retry loading models
				</button>
			{:else if discovery === 'loading'}<p>Loading models…</p>
			{:else}
				<fieldset disabled={busy}>
					<legend>Static models</legend>
					<div class="choices">
						{#each models as m (m.id)}
							<label>
								<input
									type="checkbox"
									value={m.id}
									bind:group={selected}
									onchange={rememberModels}
								/>{m.id === 'standard-kcp' ? 'KCP' : 'Falcon ' + m.version}
							</label>
						{/each}
					</div>
					{#if !selected.length}<p>Select at least one model.</p>{/if}
				</fieldset>
			{/if}
		{/if}
		{#if unable}<p role="alert">{unable}</p>
		{:else if review}
			{#if deepEnabled && fields.length === 4 && review.decision === 'choice' && !review.rows.some((row) => row.kingCapture)}
				<p>For a deep review, import a six-field FEN with both move counters.</p>
			{/if}
			{#key review}
				<ComparisonPanel {root} {review} {previous} {chosen} busy={busy || pending} {replay} />
			{/key}
			{#if review.profiles.some((p) => p.status !== 'ok') && review.rows.length}
				<button type="button" disabled={busy || pending} onclick={() => analyze(true)}>
					{pending ? 'Retrying…' : 'Retry comparison'}
				</button>
			{/if}
			<button
				type="button"
				class="primary"
				disabled={busy || pending}
				onclick={() => {
					previous = review;
					reset();
				}}
			>
				Try again
			</button>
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
								previous = undefined;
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
				disabled={!selected.length ||
					busy ||
					pending ||
					!preview?.complete ||
					draft !== moves.join(' ')}
				onclick={() => analyze()}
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
		grid-template-columns: minmax(0, 1.15fr) minmax(24rem, 1fr);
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
	legend {
		font-size: 0.85rem;
		color: #bac9dc;
		overflow-wrap: anywhere;
	}
	summary,
	.accent {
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
	fieldset {
		min-width: 0;
	}
	.choices {
		display: flex;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.choices label {
		cursor: pointer;
		display: flex;
		align-items: center;
		background: #152743;
		padding: 0.43rem;
		border: 1px solid #354c6d;
		border-radius: 0.5rem;
	}
	.choices label:has(:checked) {
		color: #e0f1ff;
		border-color: #528ada;
	}
	.choices input {
		width: 1rem;
		min-height: 1rem;
		accent-color: #447ee9;
	}
	@media (min-width: 851px) {
		.visual {
			position: sticky;
			top: 1rem;
		}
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
	}
</style>

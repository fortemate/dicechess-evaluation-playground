<!-- SPDX-FileCopyrightText: 2026 Jegors Čemisovs -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

<script lang="ts">
	import type { Comparison, ModelPin } from '$lib/contracts/comparison.js';
	let {
		review,
		previous,
		chosen,
		busy,
		replay,
	}: {
		review: Comparison;
		previous?: Comparison;
		chosen: number;
		busy: boolean;
		replay: (index: number) => void;
	} = $props();
	let expanded = $state(false);
	let copied = $state('');
	let selected = $derived(review.rows[chosen]);
	let partial = $derived(review.profiles.some((p) => p.status !== 'ok'));
	let tied = $derived(review.profiles.some((p) => p.leaderCount > 1));
	let headline = $derived(
		partial
			? 'Comparison incomplete'
			: review.profiles.length === 1
				? 'Single model'
				: review.agreement === 'different'
					? 'Different leaders'
					: tied
						? 'Shared leader with ties'
						: 'Same leader',
	);
	let alternatives = $derived(
		review.rows.some((r) => !r.played && !r.scores.some((s) => s.rank === 1) && !r.kingCapture),
	);
	function name(model: ModelPin) {
		return model.id === 'standard-kcp' ? 'KCP' : 'Falcon ' + model.version;
	}
	function earlier(model: ModelPin) {
		if (
			!previous ||
			previous.engineVersion !== review.engineVersion ||
			!previous.profiles.some(
				(p) =>
					p.model.id === model.id &&
					p.model.sha256 === model.sha256 &&
					p.model.version === model.version,
			)
		)
			return;
		return previous.rows[0]?.scores.find((s) => s.id === model.id);
	}
	async function copy() {
		const { fen, dice, ruleset, profiles, rows } = review;
		const input = {
			fen,
			dice,
			ruleset,
			profiles: profiles.map((p) => p.model),
			playedMoves: rows[0]?.moves ?? [],
		};
		try {
			await navigator.clipboard.writeText(JSON.stringify({ input, result: review }, null, 2));
			copied = 'Copied';
		} catch {
			copied = 'Clipboard unavailable';
		}
	}
</script>

<p>{review.pathsEvaluated} legal paths · {review.positionsEvaluated} distinct outcomes</p>
{#if review.decision === 'pass'}
	<strong>Forced pass · no decision to rank</strong>
{:else}
	<div class="summary">
		<strong>{review.decision === 'forced' ? 'Only one legal outcome' : headline}</strong>
		<span>
			Static scores for {review.sideToMove === 'w' ? 'White' : 'Black'} · gap to each leader in percentage
			points (pp)
		</span>
	</div>
	{#each review.profiles as p (p.model.id)}
		{#if p.status !== 'ok'}<p class="warning">
				{name(p.model)} · {p.status.toLowerCase().replaceAll('_', ' ')}
			</p>{/if}
	{/each}
	<div class="matrix" style:--count={review.profiles.length}>
		<div class="labels grid">
			<span>Turn</span>{#each review.profiles as p (p.model.id)}<span>
					{name(p.model)}{#if p.leaderCount > 1}<small>{p.leaderCount} tied</small>{/if}
				</span>{/each}
		</div>
		{#each review.rows as item, i (item.moves.join(' '))}
			{@const leader = item.kingCapture || item.scores.some((c) => c.rank === 1)}
			{#if expanded || item.played || leader || i === chosen}
				<button
					class="grid"
					type="button"
					aria-pressed={i === chosen}
					disabled={busy}
					onclick={() => replay(i)}
				>
					<span>
						<b>{item.played ? 'Played' : leader ? 'Leader' : 'Alternative'}</b>
						<small>{item.moves.join(' ')}</small>
						<small class:danger={item.threatRolls}>
							{item.kingCapture ? 'King taken' : item.threatRolls + ' / 216'}
						</small>
					</span>
					{#each review.profiles as p (p.model.id)}
						{@const score = item.scores.find((s) => s.id === p.model.id)}
						<span>
							{#if score}
								<b class:best={score.rank === 1}>#{score.rank}</b>
								<small>{(score.score * 100).toFixed(2)}%</small>
								<small>{score.gapPP.toFixed(2)} pp</small>
							{:else}—{/if}
						</span>
					{/each}
				</button>
			{/if}
		{/each}
	</div>
	{#if alternatives}<button
			type="button"
			aria-expanded={expanded}
			onclick={() => (expanded = !expanded)}
		>
			{expanded ? 'Hide alternatives' : 'Show all shortlisted turns'}
		</button>{/if}
	<p>The count under each turn shows how many of 216 rolls let your opponent capture your king.</p>
	{#if selected.equivalentPaths > 1}
		<details>
			<summary>{selected.equivalentPaths} paths to this outcome</summary>
			{#each selected.otherPaths as path (path.join(' '))}<p>{path.join(' · ')}</p>{/each}
		</details>
	{/if}
	{#if previous}
		<div class="summary">
			<strong>Previous attempt · {previous.rows[0].moves.join(' ')}</strong>
			{#each review.profiles as p (p.model.id)}
				{@const before = earlier(p.model)}
				{@const now = review.rows[0].scores.find((s) => s.id === p.model.id)}
				{#if before && now}<span>
						{name(p.model)} · #{before.rank} → #{now.rank} · {before.gapPP.toFixed(2)} → {now.gapPP.toFixed(
							2,
						)} pp
					</span>{/if}
			{/each}
		</div>
	{/if}
{/if}
<details>
	<summary>Models and versions</summary>
	<p>Engine {review.engineVersion} · {review.ruleset} · static evaluation</p>
	{#each review.profiles as p (p.model.id)}
		<p>{p.model.id} · {p.model.version} · {p.elapsedMs} ms</p>
		<p>SHA-256 · {p.model.sha256}</p>
	{/each}
</details>
<button type="button" onclick={copy}>{copied || 'Copy JSON'}</button>

<style>
	.summary,
	.matrix {
		display: grid;
		gap: 0.45rem;
		min-width: 0;
	}
	.summary {
		border-left: 3px solid #65b2ff;
		padding: 0.25rem 0.65rem;
		background: #12243e;
	}
	.summary span,
	p,
	details,
	.labels {
		font-size: 0.84rem;
		color: #bac9dc;
		overflow-wrap: anywhere;
	}
	button,
	summary {
		cursor: pointer;
	}
	button {
		background: #132540;
		border: 1px solid #3b506c;
		border-radius: 0.55rem;
		color: #eef6ff;
		padding: 0.55rem;
		font-size: 0.86rem;
	}
	button:hover {
		background: #193659;
	}
	button[aria-pressed='true'] {
		border-color: #93c5fd;
		background: #203e68;
		box-shadow: inset 3px 0 #93c5fd;
	}
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 1.4fr) repeat(var(--count), minmax(0, 1fr));
		align-items: center;
		text-align: right;
		font-variant-numeric: tabular-nums;
		gap: 0.28rem;
		overflow-wrap: anywhere;
	}
	.labels {
		padding: 0 0.55rem;
		font-weight: 600;
	}
	.grid span:first-child {
		text-align: left;
		color: #a0caff;
	}
	small {
		display: block;
		color: #cedcf1;
		font-size: 0.78rem;
	}
	.best {
		color: #74ebc1;
	}
	.danger,
	.warning {
		color: #ffd39e;
	}
	@media (max-width: 480px) {
		.grid {
			padding: 0.45rem 0.32rem;
			gap: 0.15rem;
			font-size: 0.75rem;
		}
		small {
			font-size: 0.69rem;
		}
	}
</style>

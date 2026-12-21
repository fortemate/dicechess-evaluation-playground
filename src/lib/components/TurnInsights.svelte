<!-- SPDX-FileCopyrightText: 2026 Jegors Čemisovs -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

<script lang="ts">
	import type { Comparison } from '$lib/contracts/comparison.js';
	import ReplyExample from '$lib/components/ReplyExample.svelte';
	let {
		review,
		chosen,
		busy,
		replay,
		root,
	}: {
		review: Comparison;
		chosen: number;
		busy: boolean;
		replay: (index: number) => void;
		root: string;
	} = $props();
	let played = $derived(review.rows[0]);
	let capture = $derived(review.rows.findIndex((row) => row.kingCapture));
	let shared = $derived(
		review.agreement === 'shared'
			? review.rows.findIndex(
					(row) =>
						row.scores.length === review.profiles.length &&
						row.scores.every((cell) => cell.rank === 1),
				)
			: -1,
	);
	let answered = $derived(played.scores.length);
	let votes = $derived(played.scores.filter((cell) => cell.rank === 1).length);
	let dissent = $derived(played.scores.filter((cell) => cell.rank !== 1));
	let first = $derived(review.profiles.find((p) => p.status === 'ok')?.model);
	let alternative = $derived.by(() => {
		if (capture >= 0) return capture;
		if (shared >= 0) return shared;

		return review.rows.findIndex((r) => r.scores.some((c) => c.id === first?.id && c.rank === 1));
	});
	let suggestion = $derived(first?.id === 'standard-kcp' ? 'KCP' : 'Falcon ' + first?.version);
	let example = $derived(review.rows[alternative]);
	let selected = $derived(review.rows[chosen]);
	let risk = $derived(chosen === 0 && alternative > 0 && capture < 0 ? example : selected);
</script>

<div class="insights" aria-live="polite">
	{#if capture >= 0}
		<strong>
			{played.kingCapture ? 'You captured the king.' : 'You could have won this turn.'}
		</strong>
	{:else if review.decision === 'forced'}
		<strong>Only one legal outcome</strong>
	{:else if answered !== review.profiles.length}
		<strong>Comparison incomplete</strong>
		<span>{answered} of {review.profiles.length} models responded.</span>
	{:else if answered === 1}
		<strong>Your turn ranks #{played.scores[0].rank} of {review.positionsEvaluated}.</strong>
	{:else}
		<strong>Your turn ranks first with {votes} of {answered} models.</strong>
		<span>
			{review.agreement === 'different'
				? 'Different leaders'
				: review.profiles.some((p) => p.leaderCount > 1)
					? 'Shared leader with ties'
					: 'Same leader'}
		</span>
		{#if dissent.length === 1}
			{@const model = review.profiles.find((p) => p.model.id === dissent[0].id)!.model}
			<span>
				{model.id === 'standard-kcp' ? 'KCP' : 'Falcon ' + model.version} ranks it #{dissent[0]
					.rank} of {review.positionsEvaluated}.
			</span>
		{/if}
	{/if}
	{#if alternative > 0}
		<button type="button" disabled={busy} onclick={() => replay(alternative)}>
			{capture > 0
				? 'Replay win'
				: shared > 0
					? 'Replay shared pick'
					: 'Replay ' + suggestion + ' pick'} · {example.moves.join(' ')}
		</button>
	{/if}
	{#if risk.threatRolls !== null}
		<div class="risk">
			<span>Rolls allowing your king to be taken next</span>
			{#if played.threatRolls !== null}
				<b>Played {played.threatRolls} / 216</b>
			{/if}
			{#if risk !== played}
				<b>
					{played.threatRolls !== null ? ' · ' : ''}{chosen === 0 ? 'Suggested' : 'Selected'}
					{risk.threatRolls} / 216
				</b>
			{/if}
			{#if selected.threatRolls}
				{#key chosen}
					<div class="reply">After {selected.moves.join(' ')}</div>
					<ReplyExample {root} moves={selected.moves} />
				{/key}
			{/if}
		</div>
	{/if}
</div>

<style>
	.insights {
		display: grid;
		gap: 0.35rem;
		min-width: 0;
		color: #d5e5fb;
		font-size: 0.88rem;
		overflow-wrap: anywhere;
	}
	strong {
		font-size: 1rem;
		color: #f0f7ff;
	}
	button {
		color: #b6d9ff;
		text-align: left;
		cursor: pointer;
		padding: 0.4rem 0;
		font-weight: 600;
	}
	button:enabled:hover {
		text-decoration: underline;
	}
	.risk {
		border-top: 1px solid #364d69;
		padding-top: 0.45rem;
		font-variant-numeric: tabular-nums;
	}
	.risk span {
		display: block;
		color: #bac9dc;
	}
	.reply {
		margin-top: 0.4rem;
	}
</style>

<!-- SPDX-FileCopyrightText: 2026 Jegors Čemisovs -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

<script lang="ts">
	import TurnComposer from '#lib/components/TurnComposer.svelte';
	import BrandMark from '#lib/components/BrandMark.svelte';
	import EvaluationPanel from '#lib/components/EvaluationPanel.svelte';
	import PositionEditor from '#lib/components/PositionEditor.svelte';
	import { serializeFen } from '#lib/position/fen.js';
	import { INITIAL_FEN, type PositionState } from '#lib/position/model.js';

	let { data }: { data: { turnsEnabled: boolean; deepEnabled: boolean } } = $props();
	let analysis = $state(false);
	let counters = $state('');
	let currentFen = $state(INITIAL_FEN);
	let positionReady = $state(true);

	function handlePositionChange(state: PositionState): void {
		currentFen = serializeFen(state);
	}

	function handlePositionValidityChange(valid: boolean): void {
		positionReady = valid;
	}
</script>

<svelte:head>
	<meta
		name="description"
		content="Protected playground for interactively testing Dice Chess evaluation models."
	/>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main class="playground-page">
	<div class="playground-shell">
		<header class="page-header" aria-labelledby="page-title">
			<div class="page-title">
				<BrandMark />
				<div>
					<p class="eyebrow">Fortemate internal tooling</p>
					<h1 id="page-title">{analysis ? 'Analysis Playground' : 'Evaluation Playground'}</h1>
				</div>
			</div>
			{#if data.turnsEnabled}
				<button
					class="mode"
					type="button"
					disabled={!analysis && !positionReady}
					onclick={() => (analysis = !analysis)}
				>
					{analysis ? 'Edit position' : 'Analyze a turn'}
				</button>
			{/if}
			{#if !analysis}<details class="page-about">
					<summary>About this tool</summary>
					<p>
						Construct a Dice Chess position with every semantic field explicit: side to move,
						castling rights and en-passant targets are never inferred from the board. Editing stays
						in the browser; nothing is evaluated until you deliberately press Evaluate position, and
						one press sends exactly one request through the protected same-origin gateway.
					</p>
				</details>{/if}
		</header>

		{#if analysis}
			<TurnComposer
				deepEnabled={data.deepEnabled}
				fen={[currentFen, counters].filter(Boolean).join(' ')}
			/>
		{/if}
		<div hidden={analysis}>
			<PositionEditor
				oncounters={(value) => (counters = value)}
				onchange={handlePositionChange}
				onvaliditychange={handlePositionValidityChange}
			>
				{#snippet aside()}
					<EvaluationPanel fen={currentFen} valid={positionReady} />
				{/snippet}
			</PositionEditor>
		</div>
	</div>
</main>

<style>
	.mode {
		cursor: pointer;
		border: 1px solid #42649d;
		color: #bfdbfe;
		background: #172b4a;
		font-size: 0.85rem;
		font-weight: 600;
		border-radius: 0.6rem;
		padding: 0.5rem 0.85rem;
	}
	.mode:hover {
		background: #203963;
	}
	.mode:disabled {
		opacity: 0.5;
		cursor: default;
	}
</style>

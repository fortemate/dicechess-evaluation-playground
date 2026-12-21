<!-- SPDX-FileCopyrightText: 2026 Jegors Čemisovs -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { exampleReply, ReplyRequest } from '$lib/turn/reply.js';

	let { root, moves }: ReplyRequest = $props();
	let worker: Worker | undefined;
	let failed = $state(false);
	let pending = $state(false);
	let result = $state<ReturnType<typeof exampleReply>>();
	function stop() {
		if (worker) {
			worker.onmessage = null;
			worker.onerror = null;
			worker.terminate();
		}
		worker = undefined;
		pending = false;
	}
	onDestroy(stop);
	function fail() {
		failed = true;
		stop();
	}
	function find() {
		pending = true;
		failed = false;
		try {
			worker = new Worker(new URL('../turn/reply.ts', import.meta.url), { type: 'module' });
			worker.onmessage = ({ data }) => {
				result = data;
				stop();
			};
			worker.onerror = fail;
			worker.postMessage({ root, moves: [...moves] });
		} catch {
			fail();
		}
	}
</script>

<div aria-live="polite">
	{#if result}
		Example reply · <b>{result.dice}</b> · {result.moves.join(' → ')} takes your king.
	{:else if result === null}
		No example verified.
	{:else if pending}
		<button type="button" onclick={stop}>Cancel reply search</button>
	{:else}
		{#if failed}<span>Reply search failed. Try again.</span>{/if}
		<button type="button" onclick={find}>Show a possible capture</button>
	{/if}
</div>

<style>
	button {
		color: #b6d9ff;
		cursor: pointer;
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}
	button:hover {
		color: white;
	}
</style>

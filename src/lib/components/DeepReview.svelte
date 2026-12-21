<!-- SPDX-FileCopyrightText: 2026 Jegors Čemisovs -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { deepJob, type DeepJob } from '$lib/contracts/deep.js';

	import type { ComparisonRequest } from '$lib/contracts/comparison.js';
	import { z } from 'zod';
	let { ticket, stamp, input }: { ticket: string | null; stamp: string; input: ComparisonRequest } =
		$props();
	let currentTicket = $state(untrack(() => ticket));
	let restoring = $state(false);
	let restored = $state(false);
	let changed = $state(false);
	const lifetime = new AbortController();
	const ru = typeof navigator !== 'undefined' && navigator.language.startsWith('ru');
	const text = (en: string, ruText: string) => (ru ? ruText : en);
	const stages = {
		queued: text('Waiting in queue', 'Ожидаем начала расчёта'),
		starting: text('Starting search', 'Запускаем поиск'),
		searching: text('Finding alternatives', 'Ищем альтернативы'),
		validating: text('Checking legal moves', 'Проверяем ходы'),
		comparing: text('Comparing scenarios', 'Сравниваем сценарии'),
	};
	const conclusions = {
		alternative_preferred: text('Search favours the alternative', 'Поиск предпочёл альтернативу'),
		played_preferred: text(
			'Search favours your turn in this pair',
			'В этой паре поиск предпочёл ваш ход',
		),
		direction_changed: text('The two samples disagree', 'Выборки дали противоположные результаты'),
		uncertain: text('No clear advantage', 'Нет уверенного преимущества'),
		below_threshold: text('The difference is small', 'Разница невелика'),
	};
	const comparisons = {
		same: text('Same position', 'Та же позиция'),
		target_preferred: text('Tested turn ahead', 'Проверяемый ход сильнее'),
		leader_preferred: text('Static leader ahead', 'Лидер модели сильнее'),
		direction_changed: conclusions.direction_changed,
		uncertain: conclusions.uncertain,
		below_threshold: conclusions.below_threshold,
	};
	let job = $state<DeepJob>();
	let pending = $state(false);
	let cancelling = $state(false);
	let error = $state('');
	let timer: ReturnType<typeof setTimeout>;
	let disposed = false;
	let revision = 0;
	let started = 0;
	let elapsed = $state(0);
	const phases = { searching: 1, validating: 2, comparing: 3 };
	const pp = (value: number) => (value > 0 ? '+' : '') + value.toFixed(2);
	const active = $derived(job && job.state in stages);
	const timedOut = $derived(job?.state === 'expired');
	function duration(seconds: number) {
		return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
	}
	async function restore() {
		if (disposed) return;
		restoring = true;
		restored = false;
		currentTicket = null;
		error = '';
		try {
			const response = await fetch('/api/analysis/turn', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(input),
				signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(16000)]),
			});
			if (disposed) return;
			if (response.status === 422) {
				changed = true;
				return;
			}
			if (!response.ok) throw new Error();
			const data = await response.json();
			if (disposed) return;
			if (data.deepStamp !== stamp) {
				changed = true;
				return;
			}
			if (!data.deepTicket) return;
			currentTicket = z.uuid().parse(data.deepTicket);
			restored = !timedOut;
		} catch {
			if (!disposed)
				error = text(
					'Could not restore this review. Try again.',
					'Не удалось восстановить разбор. Попробуйте ещё раз.',
				);
		} finally {
			restoring = false;
		}
	}
	async function request(method: 'GET' | 'DELETE' | 'POST', id: string) {
		const current = ++revision;
		clearTimeout(timer);
		error = '';
		try {
			const response = await fetch('/api/analysis/deep/' + id, {
				method,
				headers: { 'x-deep-review': '1', 'content-type': 'application/json' },
				keepalive: method === 'DELETE',
				signal: AbortSignal.timeout(8000),
			});
			if (current !== revision) return;
			if (response.status === 410 && method === 'POST') {
				await restore();
				return;
			}
			if (response.status === 404) {
				job = undefined;
				error = text(
					'Job unavailable. You can start another review.',
					'Задание недоступно. Можно запустить проверку заново.',
				);
				return;
			}
			if (response.status === 429) {
				error = text('Queue full. Try again shortly.', 'Очередь заполнена. Повторите позже.');
				return;
			}
			if (!response.ok) throw new Error();
			const update = deepJob.parse(await response.json());
			if (update.state === 'completed' && update.result.leaders) {
				const groups = update.result.leaders;
				if (
					groups.length !== input.profiles.length ||
					input.profiles.some((m, i) => groups[i].id !== m.id)
				)
					throw new Error();
			}
			if (current !== revision) return;
			if (disposed) {
				if (method === 'POST') void request('DELETE', update.id);
				return;
			}
			job = update;
			elapsed = Math.floor((performance.now() - started) / 1000);
			if (update.state in stages) timer = setTimeout(() => void request('GET', update.id), 900);
		} catch {
			if (current === revision)
				error = text('Could not confirm review status.', 'Не удалось получить статус проверки.');
		} finally {
			if (current === revision) {
				pending = false;
				cancelling = false;
			}
		}
	}
	async function submit() {
		if (pending || restoring || disposed) return;
		pending = true;
		restored = false;
		// A retry is an explicit new request. Verify the current owner and original
		// comparison again, even if the previous ticket is still in memory.
		if (timedOut) {
			await restore();
			if (disposed || !currentTicket) {
				pending = false;
				return;
			}
		} else {
			job = undefined;
		}
		started = performance.now();
		await request('POST', currentTicket!);
	}
	function cancel() {
		cancelling = true;
		void request('DELETE', job!.id);
	}
	onDestroy(() => {
		disposed = true;
		lifetime.abort();
		clearTimeout(timer);
		if (active && !cancelling) cancel();
	});
</script>

<section aria-label={text('Deep review', 'Глубокая проверка')}>
	<div class="heading">
		<b>D4 · {text('Deep review', 'Глубокая проверка')}</b>
		{#if active}
			<button type="button" disabled={cancelling} onclick={cancel}>
				{cancelling ? text('Cancelling…', 'Отменяем…') : text('Cancel', 'Отменить')}
			</button>
		{:else if timedOut && !changed}
			<button type="button" disabled={pending || restoring} onclick={submit}>
				{restoring
					? text('Restoring…', 'Восстанавливаем…')
					: pending
						? text('Submitting…', 'Отправляем…')
						: text('Retry deep review', 'Запустить снова')}
			</button>
		{:else if !currentTicket}
			{#if !changed}
				<button type="button" disabled={restoring} onclick={restore}>
					{restoring
						? text('Restoring…', 'Восстанавливаем…')
						: text('Restore review', 'Восстановить разбор')}
				</button>
			{/if}
		{:else if job?.state !== 'completed'}
			<button type="button" disabled={pending} onclick={submit}>
				{pending ? text('Submitting…', 'Отправляем…') : text('Check deeper', 'Проверить глубже')}
			</button>
		{/if}
	</div>
	{#if job?.timing}
		{@const t = job.timing}
		{@const wait = Math.round(t.queueMs / 1000)}
		{@const total = Math.round((t.queueMs + t.runMs) / 1000)}
		<div class="timing" role="timer" aria-label={text('Review time', 'Время проверки')}>
			<span>{text('Queue', 'В очереди')} <b>{duration(wait)}</b></span>
			<span>{text('Calculation', 'Расчёт')} <b>{duration(total - wait)}</b></span>
			<span>
				{text('Total', 'Всего')} <b>{duration(total)} / {duration(Math.round(t.limitMs / 1000))}</b>
			</span>
		</div>
	{/if}
	<div role="status">
		{#if changed}
			{text(
				'The original comparison could not be verified. Analyze the turn again.',
				'Исходный разбор подтвердить не удалось. Повторите анализ хода.',
			)}
		{:else if restored}
			{text(
				'Review restored. Choose Check deeper to start the search.',
				'Разбор восстановлен. Для запуска поиска нажмите «Проверить глубже».',
			)}
		{:else if !currentTicket && !restoring && !error}
			{text(
				'Review storage is full. Retry shortly.',
				'Хранилище разборов заполнено. Повторите позже.',
			)}
		{:else if job?.state === 'completed'}
			{@const result = job.result}
			<strong>{conclusions[result.outcome]}</strong>
			<p>{text('Alternative', 'Альтернатива')} · {result.moves.join(' → ')}</p>
			<p>{text('States compared', 'Позиций в сравнении')} · {result.candidates}</p>
			<p>{text('Alternative minus played turn, pp', 'Альтернатива минус сыгранный ход, п.п.')}</p>
			<p>
				{text('Selection', 'Отбор')}
				{pp(result.selection)} · {text('Confirmation', 'Проверка')}
				{pp(result.confirmation)}
			</p>
			<p>
				{text('95% interval', 'Интервал 95%')} [{pp(result.interval[0])}, {pp(result.interval[1])}]
			</p>
			{#if result.leaders}
				{@const played = result.outcome === 'played_preferred'}
				{@const target = played ? input.playedMoves : result.moves}
				<div class="leaders">
					<b>{text('Against static leaders', 'Сравнение с лидерами моделей')}</b>
					<p>
						{played
							? text('Played turn', 'Сыгранный ход')
							: text('Tested alternative', 'Проверяемая альтернатива')} · {target.join(' → ')}
					</p>
					<p>
						{text(
							'Tested turn minus each leader on fresh samples, pp',
							'Проверяемый ход минус каждый лидер на новых выборках, п.п.',
						)}
					</p>
					{#each result.leaders as group, i (group.id)}
						<div class="model">
							<strong>
								{group.id === 'standard-kcp' ? 'KCP' : 'Falcon ' + input.profiles[i].version}
							</strong>
							{#if group.total > group.choices.length}
								<p>
									{text('Tied leaders shown', 'Показано лидеров с равной оценкой')} · {group.choices
										.length}
									{text('of', 'из')}
									{group.total}
								</p>
							{/if}
							{#each group.choices as choice (choice.moves.join(' '))}
								<div class="pair">
									<span>{choice.moves.join(' → ')}</span>
									<b>{comparisons[choice.outcome]}</b>
									{#if choice.outcome !== 'same'}
										<span>
											{text('Sample 1', 'Выборка 1')}
											{pp(choice.selection)} · {text('Sample 2', 'Выборка 2')}
											{pp(choice.confirmation)}
										</span>
										<span>
											{text('95% interval', 'Интервал 95%')} [{pp(choice.interval[0])}, {pp(
												choice.interval[1],
											)}]
										</span>
									{/if}
								</div>
							{/each}
						</div>
					{/each}
				</div>
			{/if}
		{:else if job?.state === 'cancelled'}{text('Review cancelled.', 'Проверка отменена.')}
		{:else if job?.state === 'failed'}{text(
				'Search failed. Try again.',
				'Ошибка поиска. Попробуйте ещё раз.',
			)}
		{:else if job?.state === 'expired'}
			{#if !restoring && !pending}
				{text('Search timed out.', 'Время проверки истекло.')}
				{#if job.timing && job.timing.queueMs + job.timing.runMs < job.timing.limitMs}
					{text(
						'The calculation reached its own time limit.',
						'Сработал отдельный лимит времени на расчёт.',
					)}
				{/if}
				{text(
					'Your static scores are still available. Retry to verify the turn and start a new search.',
					'Статические оценки остались на экране. При повторном запуске мы проверим исходный ход и начнём новый поиск.',
				)}
			{/if}
		{:else if job && !error}
			{@const stage = stages[job.state]}
			<p>
				{#if job.state !== 'queued' && job.state !== 'starting'}
					{phases[job.state]}/3 ·
				{/if}
				{stage}{#if !job.timing}
					· {elapsed} {text('s', 'с')}{/if}
			</p>
			<progress aria-label={stage}></progress>
		{/if}
	</div>
	{#if error}
		<p role="alert">{error}</p>
		{#if active}<button type="button" onclick={() => void request('GET', job!.id)}>
				{text('Refresh status', 'Обновить статус')}
			</button>{/if}
	{/if}
</section>

<style>
	section {
		padding: 0.75rem;
		background: #102a31;
		border: 1px solid #29605e;
		border-radius: 0.6rem;
		font-size: 0.86rem;
		color: #d5eeeb;
		overflow-wrap: anywhere;
	}
	.heading {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	button {
		padding: 0.5rem 0.75rem;
		cursor: pointer;
		background: #9ce8d7;
		color: #093136;
		border: 0;
		border-radius: 0.45rem;
		font-weight: 600;
	}
	button:hover {
		background: #bcffee;
	}
	button:disabled {
		opacity: 0.6;
		cursor: wait;
	}
	p,
	[role='status']:not(:empty) {
		margin: 0.4rem 0 0;
	}
	.timing {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 1rem;
		margin-top: 0.6rem;
		font-variant-numeric: tabular-nums;
	}
	.timing span {
		white-space: nowrap;
	}
	.timing b {
		color: #9ce8d7;
	}
	.leaders,
	.model {
		margin-top: 0.75rem;
		padding-top: 0.6rem;
		border-top: 1px solid #29605e;
	}
	.pair {
		display: grid;
		gap: 0.16rem;
		margin-top: 0.45rem;
		font-variant-numeric: tabular-nums;
	}
	.pair b {
		color: #9ce8d7;
	}
	progress {
		width: 100%;
		accent-color: #74ebc1;
	}
	[role='alert'] {
		color: #ffd39e;
	}
</style>

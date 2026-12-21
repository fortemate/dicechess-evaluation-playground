// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { it, expect, afterEach, vi } from 'vitest';
import DeepReview from './DeepReview.svelte';
const ticket = crypto.randomUUID();
const id = crypto.randomUUID();
const input = {
	fen: 'fixture w - - 0 1',
	ruleset: 'standard-dicechess-v1' as const,
	dice: 'NPK',
	playedMoves: ['e2e4'],
	profiles: [{ id: 'standard-kcp' as const, version: 'v', sha256: 'a'.repeat(64) }],
};
const props = { ticket, stamp: 'verified', input };
const state = (state: string) => Response.json({ id, state });
const click = (name = 'Check deeper') => fireEvent.click(screen.getByRole('button', { name }));
afterEach(() => vi.unstubAllGlobals());

it('shows queue pressure, retries, and discards a late poll after cancellation', async () => {
	const late = Promise.withResolvers<Response>();
	const send = vi
		.fn()
		.mockResolvedValueOnce(new Response(null, { status: 429 }))
		.mockResolvedValueOnce(state('searching'))
		.mockReturnValueOnce(late.promise)
		.mockResolvedValueOnce(state('cancelled'));
	vi.stubGlobal('fetch', send);
	render(DeepReview, props);
	await click();
	expect(await screen.findByText(/Queue full/)).toBeTruthy();
	await click();
	expect(await screen.findByText(/Finding alternatives/)).toBeTruthy();
	await waitFor(() => expect(send).toHaveBeenCalledTimes(3), { timeout: 3000 });
	await click('Cancel');
	late.resolve(state('comparing'));
	expect(await screen.findByText('Review cancelled.')).toBeTruthy();
	expect(send).toHaveBeenLastCalledWith(
		'/api/analysis/deep/' + id,
		expect.objectContaining({ method: 'DELETE' }),
	);
});
it('cancels a job accepted after its review was removed', async () => {
	const late = Promise.withResolvers<Response>();
	const send = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValueOnce(state('cancelled'));
	vi.stubGlobal('fetch', send);
	const { unmount } = render(DeepReview, props);
	await click();
	unmount();
	late.resolve(state('queued'));
	await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
	expect(send.mock.calls[1][1].method).toBe('DELETE');
});
it('keeps inconclusive results distinct from a recommendation after a connection loss', async () => {
	const send = vi
		.fn()
		.mockResolvedValueOnce(state('queued'))
		.mockRejectedValueOnce(new Error())
		.mockResolvedValueOnce(
			Response.json({
				id,
				state: 'completed',
				result: {
					outcome: 'direction_changed',
					moves: ['e2e4'],
					candidates: 3,
					selection: 4,
					confirmation: -2,
					interval: [-4, 0],
				},
			}),
		);
	vi.stubGlobal('fetch', send);
	render(DeepReview, props);
	await click();
	expect(await screen.findByText(/Could not confirm/, {}, { timeout: 3000 })).toBeTruthy();
	await click('Refresh status');
	expect(await screen.findByText('The two samples disagree')).toBeTruthy();
	expect(screen.getByText(/e2e4/)).toBeTruthy();
});

it('restores exactly the played comparison once and waits for an explicit new search', async () => {
	const renewed = crypto.randomUUID();
	const send = vi
		.fn()
		.mockResolvedValueOnce(new Response(null, { status: 410 }))
		.mockResolvedValueOnce(Response.json({ deepTicket: renewed, deepStamp: props.stamp }))
		.mockResolvedValueOnce(state('cancelled'));
	vi.stubGlobal('fetch', send);
	render(DeepReview, props);
	await click();
	expect(await screen.findByText(/Review restored/)).toBeTruthy();
	expect(send).toHaveBeenCalledTimes(2);
	expect(send.mock.calls[1][0]).toBe('/api/analysis/turn');
	expect(JSON.parse(send.mock.calls[1][1].body)).toEqual(input);
	await click();
	expect(send.mock.calls[2][0]).toBe('/api/analysis/deep/' + renewed);
	expect(await screen.findByText('Review cancelled.')).toBeTruthy();
});

it('does not launch a different or incomplete comparison', async () => {
	const send = vi
		.fn()
		.mockResolvedValueOnce(new Response(null, { status: 410 }))
		.mockResolvedValueOnce(Response.json({ deepTicket: id, deepStamp: 'changed' }));
	vi.stubGlobal('fetch', send);
	render(DeepReview, props);
	await click();
	expect(await screen.findByText(/could not be verified/)).toBeTruthy();
	expect(screen.queryByRole('button')).toBeNull();
	expect(send).toHaveBeenCalledTimes(2);
});

it('can retry a busy refresh without replaying the expired ticket', async () => {
	const send = vi
		.fn()
		.mockResolvedValueOnce(new Response(null, { status: 410 }))
		.mockResolvedValueOnce(new Response(null, { status: 429 }))
		.mockResolvedValueOnce(Response.json({ deepTicket: id, deepStamp: props.stamp }));
	vi.stubGlobal('fetch', send);
	render(DeepReview, props);
	await click();
	expect(await screen.findByText(/Could not restore/)).toBeTruthy();
	await click('Restore review');
	expect(await screen.findByText(/Review restored/)).toBeTruthy();
	expect(send.mock.calls[2][0]).toBe('/api/analysis/turn');
});

it('aborts recovery on leaving the original comparison', async () => {
	const late = Promise.withResolvers<Response>();
	const send = vi
		.fn()
		.mockResolvedValueOnce(new Response(null, { status: 410 }))
		.mockReturnValueOnce(late.promise);
	vi.stubGlobal('fetch', send);
	const { unmount } = render(DeepReview, props);
	await click();
	await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
	unmount();
	expect(send.mock.calls[1][1].signal.aborted).toBe(true);
	late.resolve(Response.json({ deepTicket: id, deepStamp: props.stamp }));
	expect(send).toHaveBeenCalledTimes(2);
});

const samplePair = {
	moves: ['g1f3'],
	outcome: 'target_preferred',
	selection: 3,
	confirmation: 2.5,
	interval: [1, 4],
};
const same = { moves: ['e2e4'], outcome: 'same' };
const completed = (leaders: unknown, outcome = 'played_preferred') =>
	Response.json({
		id,
		state: 'completed',
		result: { ...samplePair, moves: ['b1c3'], outcome, candidates: 4, leaders },
	});
it('labels the played reference and keeps shared leaders, ties and missing rows visible', async () => {
	const profiles = [
		input.profiles[0],
		{ ...input.profiles[0], id: 'falcon-static-v2' as const, version: 'test2' },
		{ ...input.profiles[0], id: 'falcon-static-v1' as const, version: 'test1' },
	];
	const choices = [[same, samplePair], [same], [{ ...samplePair, outcome: 'leader_preferred' }]];
	const groups = profiles.map(({ id }, i) => ({ id, total: i === 0 ? 3 : 1, choices: choices[i] }));
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(completed(groups)));
	render(DeepReview, { ...props, input: { ...input, profiles } });
	await click();
	expect(await screen.findByText('Played turn · e2e4')).toBeTruthy();
	expect(screen.getAllByText('Same position')).toHaveLength(2);
	expect(screen.getByText('Tied leaders shown · 2 of 3')).toBeTruthy();
	for (const label of [
		'KCP',
		'Falcon test1',
		'Falcon test2',
		'Tested turn ahead',
		'Static leader ahead',
	])
		expect(screen.getByText(label)).toBeTruthy();
	expect(screen.getAllByText(/Sample 1 \+3.00 · Sample 2 \+2.50/)).toHaveLength(2);
});
it('shows a tested alternative even when there is no confident primary winner', async () => {
	vi.stubGlobal(
		'fetch',
		vi
			.fn()
			.mockResolvedValue(
				completed(
					[{ id: 'standard-kcp', total: 1, choices: [{ ...samplePair, outcome: 'uncertain' }] }],
					'direction_changed',
				),
			),
	);
	render(DeepReview, props);
	await click();
	expect(await screen.findByText('Tested alternative · b1c3')).toBeTruthy();
	expect(screen.getByText('No clear advantage')).toBeTruthy();
});
it.each(
	[
		[{ id: 'falcon-static-v1', total: 1, choices: [same] }],
		[{ id: 'standard-kcp', total: 1, choices: [same, samplePair] }],
		[{ id: 'standard-kcp', total: 2, choices: [same, same] }],
		[{ id: 'standard-kcp', total: 1, choices: [{ ...samplePair, interval: [2, 1] }] }],
	].map((groups) => ({ groups })),
)('rejects invalid or mismatched leader sets', async ({ groups }) => {
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue(completed(groups)));
	render(DeepReview, props);
	await click();
	expect(await screen.findByText(/Could not confirm/)).toBeTruthy();
});

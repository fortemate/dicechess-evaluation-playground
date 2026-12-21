// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { it, expect, afterEach, vi } from 'vitest';
import DeepReview from './DeepReview.svelte';
const ticket = crypto.randomUUID();
const id = crypto.randomUUID();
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
	render(DeepReview, { ticket });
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
	const { unmount } = render(DeepReview, { ticket });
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
	render(DeepReview, { ticket });
	await click();
	expect(await screen.findByText(/Could not confirm/, {}, { timeout: 3000 })).toBeTruthy();
	await click('Refresh status');
	expect(await screen.findByText('The two samples disagree')).toBeTruthy();
	expect(screen.getByText(/e2e4/)).toBeTruthy();
});

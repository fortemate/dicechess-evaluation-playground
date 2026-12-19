// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { expect, it, vi, afterAll } from 'vitest';
import { INITIAL_FEN } from '#lib/position/model.js';
const postMessage = vi.fn();
const scope = { postMessage, onmessage: vi.fn() };
vi.stubGlobal('self', scope);
const { preview } = await import('./worker.js');
afterAll(() => vi.unstubAllGlobals());
const root = INITIAL_FEN + ' 0 1 NPK';
it('walks only prefixes of legal complete paths from the original roll', () => {
	scope.onmessage({ data: { root, moves: [] } });
	expect(postMessage.mock.calls[0][0].allowed).toContain('e2e4');
	expect(preview({ root, moves: ['e2e4'] })?.playable).toBe('NK');
	expect(preview({ root, moves: ['e2e4', 'e4e5'] })).toBeNull();
	expect(preview({ root, moves: ['constructor'] })).toBeNull();
	expect(preview({ root, moves: ['e2e4', 'g1f3', 'e1e2'] })).toMatchObject({
		complete: true,
		allowed: [],
		playable: '',
		fen: expect.stringContaining(' b kq e3 2 1'),
	});
});
it('distinguishes invalid input from pass and handles promotion, castling and early wins', () => {
	expect(preview({ root: 'bad', moves: [] })).toBeNull();
	expect(preview({ root: '4k3/8/8/8/8/8/8/4K3 b - - 0 1 qqq', moves: [] })).toMatchObject({
		complete: true,
		allowed: [],
	});
	expect(preview({ root: '4k3/8/8/8/8/8/8/4R1K1 w - - 0 1 RRR', moves: ['e1e8'] })?.complete).toBe(
		true,
	);
	expect(preview({ root: '4k3/8/8/8/8/8/8/4K2R w K - 0 1 KRQ', moves: ['e1g1'] })?.complete).toBe(
		true,
	);
	expect(preview({ root: '4k3/P7/8/8/8/8/8/4K3 w - - 0 1 PNN', moves: ['a7a8n'] })?.fen).toMatch(
		/^N3k3/,
	);
});

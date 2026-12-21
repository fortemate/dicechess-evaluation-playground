// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { applyTurn } from '@fortemate/dicechess-engine';
import { afterAll, expect, it, vi } from 'vitest';
const scope = { postMessage: vi.fn(), onmessage: vi.fn() };
vi.stubGlobal('self', scope);
const { exampleReply } = await import('./reply.js');
afterAll(() => vi.unstubAllGlobals());

it('returns a legal capture in both orientations, including multi-step replies', () => {
	for (const data of [
		{ root: 'r6k/8/8/8/8/8/8/5K2 w - - 0 1 KPP', moves: ['f1e1'] },
		{ root: '6k1/8/8/8/8/8/8/R6K b - - 0 1 kpp', moves: ['g8f8'] },
	]) {
		scope.onmessage({ data });
		const { dice, moves } = scope.postMessage.mock.lastCall![0];
		expect(moves.length).toBeGreaterThan(1);
		const after = applyTurn(data.root, data.moves)!;
		const white = after.split(' ')[1] === 'w';
		const end = applyTurn(after + ' ' + (white ? dice : dice.toLowerCase()), moves)!;
		expect(end.split(' ')[0]).not.toContain(white ? 'k' : 'K');
	}
});
it('does not invent replies for illegal turns, terminal states or safe kings', () => {
	const root = '4k3/8/8/8/8/8/8/4R1K1 w - - 0 1 RRR';
	expect(exampleReply({ root, moves: ['e1e8'] })).toBeNull();
	expect(exampleReply({ root, moves: ['g1f1'] })).toBeNull();
	expect(exampleReply({ root: '4k3/8/8/8/8/8/8/4K3 w - - 0 1 KQQ', moves: ['e1f1'] })).toBeNull();
});

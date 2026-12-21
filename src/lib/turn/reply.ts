// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { applyTurn, getLegalTurnTree, type MoveTree } from '@fortemate/dicechess-engine';

export interface ReplyRequest {
	root: string;
	moves: string[];
}

// Only visit distinct multisets. A roll permits the same turn in any order.
function* rolls() {
	const faces = 'PNBRQK';
	for (let i = 0; i < faces.length; i++)
		for (let j = i; j < faces.length; j++)
			for (let k = j; k < faces.length; k++) yield faces[i] + faces[j] + faces[k];
}

function capture(tree: MoveTree, target: string): string[] | undefined {
	for (const [move, next] of Object.entries(tree)) {
		if (move.slice(2, 4) === target) return [move];
		const tail = capture(next, target);
		if (tail) return [move, ...tail];
	}
	return undefined;
}

export function exampleReply({ root, moves }: ReplyRequest) {
	const after = applyTurn(root, moves);
	if (!after) return null;
	const [board, side] = after.split(' ');
	const king = side === 'w' ? 'k' : 'K';
	const square = board
		.replaceAll('/', '')
		.replace(/[1-8]/g, (n) => '.'.repeat(Number(n)))
		.indexOf(king);
	if (square < 0 || !board.includes(side === 'w' ? 'K' : 'k')) return null;
	const target = 'abcdefgh'[square % 8] + (8 - Math.floor(square / 8));
	for (const dice of rolls()) {
		const fen = after + ' ' + (side === 'w' ? dice : dice.toLowerCase());
		const path = capture(getLegalTurnTree(fen), target);
		if (path) return { dice, moves: path };
	}
	return null;
}

self.onmessage = (event: MessageEvent<ReplyRequest>) => self.postMessage(exampleReply(event.data));

// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import {
	getLegalTurnTree,
	getPlayableDice,
	applyMove,
	applyTurn,
	type MoveTree,
} from '@fortemate/dicechess-engine';

export interface PreviewRequest {
	root: string;
	moves: string[];
}
export interface Preview {
	fen: string;
	allowed: string[];
	playable: string;
	complete: boolean;
}
let root: string;
let tree: MoveTree;

// Always walk the original maximal-turn tree. Independent move queries lose the roll's constraints.
export function preview(request: PreviewRequest): Preview | null {
	if (root !== request.root) {
		tree = getLegalTurnTree(request.root);
		root = request.root;
	}
	let node = tree;
	let fen = root;
	for (const uci of request.moves) {
		if (!Object.hasOwn(node, uci)) return null;
		node = node[uci];
		fen = applyMove(fen, uci.slice(0, 2), uci.slice(2, 4), uci[4])!;
	}
	const allowed = Object.keys(node);
	const complete = allowed.length === 0;
	if (complete) {
		const final = applyTurn(root, request.moves);
		return final ? { fen: final, allowed, playable: '', complete } : null;
	}
	return { fen, allowed, complete, playable: getPlayableDice(root, request.moves)!.toUpperCase() };
}
self.onmessage = (event: MessageEvent<PreviewRequest>) => self.postMessage(preview(event.data));

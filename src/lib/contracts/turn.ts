// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { z } from 'zod';
import { validateFen } from '#lib/position/fen.js';

const ruleset = z.literal('standard-dicechess-v1');
const moves = z.array(z.string().regex(/^[a-h][1-8][a-h][1-8][nbrq]?$/)).max(3);
const profile = z.literal('standard-kcp');
export const turnRequest = z.strictObject({
	ruleset,
	profiles: z.tuple([profile]),
	fen: z
		.string()
		.max(256)
		.transform((fen) => fen.trim().replace(/\s+/g, ' '))
		.refine((f) => validateFen(f).valid),
	dice: z.string().regex(/^[PNBRQK]{3}$/),
	playedMoves: moves,
});
export type TurnRequest = z.infer<typeof turnRequest>;

const row = z.object({
	moves: moves.min(1),
	played: z.boolean(),
	score: z.number().min(0).max(1),
	rank: z.int().positive(),
	gapPP: z.number().min(0).max(100),
});
const text = z.string().trim().min(1).max(256);
const response = z.object({
	schemaVersion: z.literal(1),
	fen: text,
	dice: text,
	sideToMove: z.enum(['w', 'b']),
	decision: z.enum(['pass', 'forced', 'choice']),
	pathsEvaluated: z.int().nonnegative(),
	positionsEvaluated: z.int().nonnegative(),
	rows: z.array(row).max(6),
	provenance: z.object({
		engineVersion: text,
		modelId: text,
		modelSha256: z.string().regex(/^[a-f0-9]{64}$/i),
		rulesetVersion: ruleset,
		evaluationProfile: profile,
		featureSchema: text,
		algorithm: text,
	}),
});
export type TurnResponse = z.infer<typeof response>;
export function parseTurnResponse(raw: unknown, request: TurnRequest): TurnResponse | undefined {
	const result = response.safeParse(raw);
	if (!result.success) return;
	const data = result.data;
	const { rows, positionsEvaluated: n, pathsEvaluated: paths, decision } = data;
	if (
		data.fen !== request.fen ||
		data.dice !== request.dice ||
		data.sideToMove !== request.fen.split(' ')[1]
	)
		return;
	if (n === 0)
		return decision === 'pass' &&
			paths === 0 &&
			rows.length === 0 &&
			request.playedMoves.length === 0
			? data
			: undefined;
	if (paths < n || rows.length > n || decision !== (n === 1 ? 'forced' : 'choice')) return;
	const leader = rows.find((r) => r.rank === 1);
	if (!leader || rows[0].moves.join(' ') !== request.playedMoves.join(' ')) return;
	if (new Set(rows.map((r) => r.moves.join(' '))).size !== rows.length) return;
	// Only a subset is visible. Rank gaps are legal, reversed order and inconsistent ties are not.
	for (const [i, r] of rows.entries()) {
		if (
			r.played !== (i === 0) ||
			r.rank > n ||
			r.score > leader.score ||
			Math.abs(100 * (leader.score - r.score) - r.gapPP) > 1e-7
		)
			return;
		const better = rows.filter((other) => other.score > r.score).length;
		if (better >= r.rank) return;
		if (rows.some((other) => Math.sign(other.rank - r.rank) !== Math.sign(r.score - other.score)))
			return;
	}
	return data;
}

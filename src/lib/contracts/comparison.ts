// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { z } from 'zod';
import { turnRequest } from '$lib/contracts/turn.js';

export const profileId = z.enum(['standard-kcp', 'falcon-static-v1', 'falcon-static-v2']);
const version = z.string().trim().min(1).max(256);
const model = z.object({ id: profileId, version, sha256: z.string().regex(/^[a-f0-9]{64}$/) });
export type ModelPin = z.infer<typeof model>;
export const registry = z
	.array(model)
	.min(1)
	.max(3)
	.refine((items) => new Set(items.map((m) => m.id)).size === items.length);
export const comparisonRequest = turnRequest.extend({ profiles: registry });
export type ComparisonRequest = z.infer<typeof comparisonRequest>;
const path = turnRequest.shape.playedMoves.min(1);
const column = z.object({
	model,
	status: z.enum([
		'ok',
		'MODEL_UNAVAILABLE',
		'DEADLINE_EXCEEDED',
		'ANALYSIS_BUSY',
		'INTERNAL_FAILURE',
	]),
	elapsedMs: z.int().nonnegative(),
	leaderCount: z.int().nonnegative(),
});
const cell = z.object({
	id: profileId,
	rank: z.int().positive(),
	score: z.number().min(0).max(1),
	gapPP: z.number().min(0).max(100),
});
const row = z.object({
	moves: path,
	played: z.boolean(),
	equivalentPaths: z.int().positive(),
	otherPaths: z.array(path).max(3),
	kingCapture: z.boolean(),
	threatRolls: z.int().min(0).max(216).nullable(),
	scores: z.array(cell).max(3),
});
const comparison = z.object({
	schemaVersion: z.literal(2),
	engineVersion: version,
	ruleset: turnRequest.shape.ruleset,
	fen: version,
	dice: version,
	sideToMove: z.enum(['w', 'b']),
	decision: z.enum(['pass', 'forced', 'choice']),
	pathsEvaluated: z.int().nonnegative(),
	positionsEvaluated: z.int().nonnegative(),
	profiles: z.array(column).min(1).max(3),
	agreement: z.enum(['shared', 'different', 'incomplete']),
	rows: z.array(row).max(16),
});
export type Comparison = z.infer<typeof comparison>;

function validRanking(data: Comparison, index: number, profile: Comparison['profiles'][number]) {
	const values = data.rows.map((r) => ({ ...r.scores[index], exact: r.kingCapture }));
	const leaders = values.filter((v) => v.rank === 1);
	if (
		!leaders.length ||
		leaders.length > profile.leaderCount ||
		profile.leaderCount > data.positionsEvaluated
	)
		return false;
	const best = leaders[0].score;
	// An exact capture wins a tie with a saturated estimate. All other ties share rank.
	return values.every((v) => {
		const better = values.filter(
			(w) => w.score > v.score || (w.score === v.score && w.exact && !v.exact),
		);
		return (
			v.id === profile.model.id &&
			v.rank <= data.positionsEvaluated &&
			better.length < v.rank &&
			(!v.exact || (v.rank === 1 && v.score === 1)) &&
			Math.abs(100 * (best - v.score) - v.gapPP) < 1e-7 &&
			values.every(
				(w) =>
					Math.sign(w.rank - v.rank) ===
					Math.sign(v.score - w.score || Number(v.exact) - Number(w.exact)),
			)
		);
	});
}

export function parseComparison(raw: unknown, request: ComparisonRequest): Comparison | undefined {
	const data = comparison.safeParse(raw).data;
	if (
		!data ||
		data.fen !== request.fen ||
		data.dice !== request.dice ||
		data.sideToMove !== request.fen.split(' ')[1] ||
		JSON.stringify(data.profiles.map((p) => p.model)) !== JSON.stringify(request.profiles)
	)
		return;
	const {
		rows,
		positionsEvaluated: n,
		pathsEvaluated: paths,
		decision,
		profiles,
		agreement,
	} = data;
	const ok = profiles.filter((p) => p.status === 'ok');
	if (!n)
		return decision === 'pass' &&
			paths === 0 &&
			!rows.length &&
			!request.playedMoves.length &&
			agreement === 'incomplete'
			? data
			: undefined;
	if (
		paths < n ||
		rows.length > n ||
		decision !== (n === 1 ? 'forced' : 'choice') ||
		!rows.length ||
		rows[0].moves.join(' ') !== request.playedMoves.join(' ') ||
		new Set(rows.map((r) => r.moves.join(' '))).size !== rows.length ||
		rows.some(
			(r, i) =>
				r.played !== (i === 0) ||
				r.scores.length !== ok.length ||
				r.kingCapture !== (r.threatRolls === null) ||
				r.otherPaths.length >= r.equivalentPaths ||
				r.equivalentPaths > paths,
		) ||
		(!ok.length && !rows.some((r) => r.kingCapture)) ||
		(agreement === 'incomplete') !== (ok.length < 2 || ok.length !== profiles.length) ||
		!ok.every((p, i) => validRanking(data, i, p))
	)
		return;
	return data;
}

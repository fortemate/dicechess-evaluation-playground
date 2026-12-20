// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { expect, it } from 'vitest';
import { INITIAL_FEN } from '$lib/position/model.js';
import { comparisonRequest, parseComparison } from '$lib/contracts/comparison.js';

const a = { id: 'standard-kcp', version: 'first', sha256: 'a'.repeat(64) };
const b = { ...a, id: 'falcon-static-v1' };
const request = comparisonRequest.parse({
	fen: INITIAL_FEN,
	dice: 'NPK',
	ruleset: 'standard-dicechess-v1',
	playedMoves: ['e2e4', 'g1f3', 'e1e2'],
	profiles: [a, b],
});
const best = { id: a.id, rank: 1, score: 0.75, gapPP: 0 };
const lower = { ...best, rank: 9, score: 0.25, gapPP: 50 };
const played = {
	played: true,
	moves: request.playedMoves,
	scores: [best, { ...lower, id: b.id }],
	equivalentPaths: 2,
	otherPaths: [],
	kingCapture: false,
	threatRolls: 2,
};
const other = {
	...played,
	played: false,
	moves: ['b1c3', 'e2e4', 'e1e2'],
	scores: [lower, { ...best, id: b.id }],
};
const result = {
	schemaVersion: 2,
	engineVersion: 'fixture',
	sideToMove: 'w',
	ruleset: request.ruleset,
	fen: request.fen,
	dice: request.dice,
	decision: 'choice',
	pathsEvaluated: 68,
	positionsEvaluated: 23,
	agreement: 'different',
	profiles: request.profiles.map((model) => ({
		model,
		leaderCount: 1,
		status: 'ok',
		elapsedMs: 1,
	})),
	rows: [played, other],
};
const failed = result.profiles.map((p) => ({ ...p, status: 'MODEL_UNAVAILABLE', leaderCount: 0 }));
it('retains cross-model rankings, terminal priority, forced turns, partial results and passes', () => {
	expect(parseComparison({ ...result, privateInfo: 'redact' }, request)).toEqual(result);
	const capture = {
		...played,
		kingCapture: true,
		threatRolls: null,
		scores: played.scores.map((s) => ({ ...best, id: s.id, score: 1 })),
	};
	const tied = { ...other, scores: capture.scores.map((s) => ({ ...s, rank: 2 })) };
	const exact = { ...result, rows: [capture, tied], agreement: 'shared' };
	expect(parseComparison(exact, request)).toEqual(exact);
	const forced = { ...exact, rows: [capture], decision: 'forced', positionsEvaluated: 1 };
	expect(parseComparison(forced, request)).toEqual(forced);
	const partial = {
		...result,
		agreement: 'incomplete',
		profiles: [result.profiles[0], failed[1]],
		rows: result.rows.map((r) => ({ ...r, scores: r.scores.slice(0, 1) })),
	};
	expect(parseComparison(partial, request)).toEqual(partial);
	const rulesOnly = {
		...forced,
		agreement: 'incomplete',
		profiles: failed,
		rows: [{ ...capture, scores: [] }],
	};
	expect(parseComparison(rulesOnly, request)).toEqual(rulesOnly);
	const pass = {
		...result,
		agreement: 'incomplete',
		decision: 'pass',
		rows: [],
		positionsEvaluated: 0,
		pathsEvaluated: 0,
	};
	expect(parseComparison(pass, { ...request, playedMoves: [] })).toEqual(pass);
	expect(parseComparison(pass, request)).toBeUndefined();
});
it('rejects malformed, stale, reordered or incomplete matrices', () => {
	expect(comparisonRequest.safeParse({ ...request, profiles: [a, a] }).success).toBe(false);
	const replace = (change: object) => ({ rows: [{ ...played, ...change }, other] });
	for (const change of [
		{ schemaVersion: 1 },
		{ fen: 'other' },
		{ dice: 'NNN' },
		{ sideToMove: 'b' },
		{ profiles: result.profiles.toReversed() },
		{ pathsEvaluated: 1 },
		{ positionsEvaluated: 1 },
		{ decision: 'pass' },
		{ rows: [] },
		{ rows: [other, played] },
		{ rows: [played, played] },
		replace({ played: false }),
		replace({ scores: [] }),
		replace({ kingCapture: true }),
		replace({ equivalentPaths: 70 }),
		replace({ otherPaths: [other.moves, other.moves] }),
		{ profiles: failed, agreement: 'incomplete', rows: [{ ...played, scores: [] }] },
		{ agreement: 'incomplete' },
		{ rows: [played] },
		replace({ threatRolls: 217 }),
		...[
			{ score: 0.1 },
			{ gapPP: 3 },
			{ id: b.id },
			{ rank: 24 },
			{ rank: 3 },
			{ score: lower.score },
		].map((c) => replace({ scores: [{ ...best, ...c }, played.scores[1]] })),
		{ rows: [played, { ...other, scores: [{ ...lower, rank: 1 }, other.scores[1]] }] },
		{
			rows: [
				played,
				{ ...other, scores: [{ ...lower, rank: 2, score: best.score, gapPP: 0 }, other.scores[1]] },
			],
		},
	])
		expect(parseComparison({ ...result, ...change }, request)).toBeUndefined();
});

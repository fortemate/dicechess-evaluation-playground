// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { expect, it } from 'vitest';
import { INITIAL_FEN } from '#lib/position/model.js';
import { turnRequest, parseTurnResponse } from './turn.js';

const request = turnRequest.parse({
	fen: INITIAL_FEN,
	dice: 'NPK',
	ruleset: 'standard-dicechess-v1',
	profiles: ['standard-kcp'],
	playedMoves: ['e2e4', 'g1f3', 'e1e2'],
});
const played = { moves: request.playedMoves, played: true, score: 0.5, rank: 7, gapPP: 25 };
const leader = { moves: ['b1c3', 'e2e4', 'e1e2'], played: false, score: 0.75, rank: 1, gapPP: 0 };
const result = {
	schemaVersion: 1,
	fen: INITIAL_FEN,
	dice: 'NPK',
	sideToMove: 'w',
	pathsEvaluated: 68,
	positionsEvaluated: 23,
	decision: 'choice',
	rows: [played, leader],
	provenance: {
		modelId: 'fixture',
		modelSha256: 'a'.repeat(64),
		engineVersion: 'fixture',
		featureSchema: 'test',
		algorithm: 'test',
		evaluationProfile: 'standard-kcp',
		rulesetVersion: request.ruleset,
	},
};

it('normalizes whitespace without dropping clocks before matching responses', () => {
	const fen = INITIAL_FEN + ' 4 42';
	const normalized = turnRequest.parse({
		...request,
		fen: '  ' + fen.replaceAll(' ', '  \t') + ' ',
	});
	expect(normalized.fen).toBe(fen);
	expect(parseTurnResponse({ ...result, fen }, normalized)).toBeDefined();
});
it('validates a closed request with a required path', () => {
	for (const bad of [
		{ dice: 'PN' },
		{ fen: 'bad' },
		{ profiles: [] },
		{ playedMoves: undefined },
		{ playedMoves: ['PASS'] },
		{ extra: true },
		{ ruleset: '960' },
	])
		expect(turnRequest.safeParse({ ...request, ...bad }).success).toBe(false);
});
it('keeps the submitted row outside the top list and drops unrecognized upstream fields', () => {
	expect(parseTurnResponse({ ...result, privateInfo: 'redacted' }, request)).toEqual(result);
	const only = { ...played, score: 0.9, rank: 1, gapPP: 0 };
	const forced = { ...result, decision: 'forced', positionsEvaluated: 1, rows: [only] };
	expect(parseTurnResponse(forced, request)).toEqual(forced);
	expect(parseTurnResponse({ ...forced, decision: 'choice' }, request)).toBeUndefined();
	expect(
		parseTurnResponse({ ...result, rows: [only, { ...leader, score: 0.9 }] }, request),
	).toBeDefined();
});
it('rejects stale inputs, invalid rankings and inconsistent responses', () => {
	for (const bad of [
		{ schemaVersion: 2 },
		{ fen: 'other' },
		{ sideToMove: 'b' },
		{ dice: 'NNN' },
		{ pathsEvaluated: 1 },
		{ positionsEvaluated: 1 },
		{ decision: 'pass' },
		{ rows: [] },
		{ rows: [leader] },
		{ rows: [played, leader, leader] },
		{ provenance: null },
	])
		expect(parseTurnResponse({ ...result, ...bad }, request)).toBeUndefined();
	for (const patch of [
		{ played: false },
		{ rank: 24 },
		{ score: 0.75 },
		{ score: 0.9 },
		{ gapPP: 2 },
		{ score: NaN },
	])
		expect(
			parseTurnResponse({ ...result, rows: [{ ...played, ...patch }, leader] }, request),
		).toBeUndefined();
});
it('only accepts an empty pass', () => {
	const pass = { ...result, decision: 'pass', rows: [], positionsEvaluated: 0, pathsEvaluated: 0 };
	const input = { ...request, playedMoves: [] };
	expect(parseTurnResponse(pass, input)).toEqual(pass);
	for (const patch of [{ decision: 'forced' }, { pathsEvaluated: 1 }, { rows: [played] }])
		expect(parseTurnResponse({ ...pass, ...patch }, input)).toBeUndefined();
	expect(parseTurnResponse(pass, request)).toBeUndefined();
});

it('allows omitted ranks but rejects inverted scores, impossible ties and undercounted leaders', () => {
	const alternative = {
		...leader,
		moves: ['d2d3', 'b1c3', 'e1d2'],
		rank: 4,
		score: 0.6,
		gapPP: 15,
	};
	const withRow = (rank: number) =>
		parseTurnResponse({ ...result, rows: [played, leader, { ...alternative, rank }] }, request);
	expect(withRow(4)).toBeDefined();
	expect(withRow(8)).toBeUndefined();
	expect(withRow(7)).toBeUndefined();
	const tied = { ...leader, moves: alternative.moves };
	const ranked = (rank: number) =>
		parseTurnResponse({ ...result, rows: [{ ...played, rank }, leader, tied] }, request);
	expect(ranked(2)).toBeUndefined();
	expect(ranked(3)).toBeDefined();
});

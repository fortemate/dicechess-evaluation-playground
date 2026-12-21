// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/svelte';
import { expect, it, vi } from 'vitest';
import type { Comparison } from '$lib/contracts/comparison.js';
import TurnInsights from './TurnInsights.svelte';

const models = ['falcon-static-v2', 'standard-kcp', 'falcon-static-v1'] as const;
const review: Comparison = {
	schemaVersion: 2,
	engineVersion: 'fixture',
	ruleset: 'standard-dicechess-v1',
	fen: '4k3/8/8/8/8/8/8/4R1K1 w - - 0 1',
	dice: 'RQQ',
	sideToMove: 'w',
	pathsEvaluated: 7,
	positionsEvaluated: 7,
	decision: 'choice',
	agreement: 'shared',
	profiles: models.map((id) => ({
		model: { id, version: 'test', sha256: 'a'.repeat(64) },
		status: 'ok',
		elapsedMs: 1,
		leaderCount: 2,
	})),
	rows: ['e1e2', 'e1e3'].map((move, i) => ({
		moves: [move],
		played: i === 0,
		kingCapture: false,
		equivalentPaths: 1,
		otherPaths: [],
		threatRolls: i ? 0 : 1,
		scores: models.map((id) => ({ id, rank: i || id !== models[0] ? 1 : 3, score: 0.5, gapPP: 0 })),
	})),
};

function show(data: Comparison) {
	const replay = vi.fn();
	render(TurnInsights, {
		review: data,
		root: data.fen + ' ' + data.dice,
		chosen: 0,
		busy: false,
		replay,
	});
	return replay;
}
it('counts tied votes separately from sharing a leader and names the dissenter', () => {
	const replay = show(review);
	expect(screen.getByText('Your turn ranks first with 2 of 3 models.')).toBeTruthy();
	expect(screen.getByText('Shared leader with ties')).toBeTruthy();
	expect(screen.getByText('Falcon test ranks it #3 of 7.')).toBeTruthy();
	screen.getByRole('button', { name: /Replay shared pick/ }).click();
	expect(replay).toHaveBeenCalledWith(1);
});
it('prioritizes an exact win even without a single model response', () => {
	const data = structuredClone(review);
	data.profiles.forEach((p) => {
		p.status = 'DEADLINE_EXCEEDED';
		p.leaderCount = 0;
	});
	data.rows.forEach((r) => (r.scores = []));
	data.rows[1] = { ...data.rows[1], kingCapture: true, threatRolls: null, moves: ['e1e8'] };
	data.agreement = 'incomplete';
	show(data);
	expect(screen.getByText('You could have won this turn.')).toBeTruthy();
	expect(screen.getByRole('button', { name: /Replay win · e1e8/ })).toBeTruthy();
	expect(screen.queryByText(/models\./)).toBeNull();
});
it('reports one model without implying agreement', () => {
	show({
		...review,
		profiles: review.profiles.slice(0, 1),
		agreement: 'incomplete',
		rows: review.rows.map((r) => ({ ...r, scores: r.scores.slice(0, 1) })),
	});
	expect(screen.getByText('Your turn ranks #3 of 7.')).toBeTruthy();
	expect(screen.queryByText(/leader/i)).toBeNull();
});

it('can inspect a risky alternative even after playing an exact win', () => {
	const data = structuredClone(review);
	data.rows[0] = { ...data.rows[0], kingCapture: true, threatRolls: null, moves: ['e1e8'] };
	data.rows[1].threatRolls = 12;
	render(TurnInsights, {
		review: data,
		root: data.fen + ' ' + data.dice,
		chosen: 1,
		busy: false,
		replay: vi.fn(),
	});
	expect(screen.getByText('Selected 12 / 216')).toBeTruthy();
	expect(screen.queryByText(/Played .*216/)).toBeNull();
	expect(screen.getByRole('button', { name: 'Show a possible capture' })).toBeTruthy();
});

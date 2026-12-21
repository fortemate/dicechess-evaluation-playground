// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { z } from 'zod';
import { profileId } from './comparison.js';
import { turnRequest } from './turn.js';

const gap = z.number().min(-100).max(100);
const path = turnRequest.shape.playedMoves.min(1);
const interval = z.tuple([z.number(), z.number()]).refine(([lo, hi]) => lo <= hi);
const leader = z.discriminatedUnion('outcome', [
	z.object({ moves: path, outcome: z.literal('same') }),
	z.object({
		moves: path,
		outcome: z.enum([
			'target_preferred',
			'leader_preferred',
			'direction_changed',
			'uncertain',
			'below_threshold',
		]),
		selection: gap,
		confirmation: gap,
		interval,
	}),
]);
const group = z
	.object({
		id: profileId,
		total: z.int().positive(),
		choices: z.array(leader).min(1).max(16),
	})
	.refine(
		({ total, choices }) =>
			choices.length <= total &&
			new Set(choices.map((c) => c.moves.join(' '))).size === choices.length,
	);
const result = z.object({
	moves: path,
	outcome: z.enum([
		'alternative_preferred',
		'played_preferred',
		'direction_changed',
		'uncertain',
		'below_threshold',
	]),
	selection: gap,
	confirmation: gap,
	interval,
	// Older workers return only the original paired comparison.
	leaders: z
		.array(group)
		.min(1)
		.max(3)
		.refine((groups) => new Set(groups.map((g) => g.id)).size === groups.length)
		.optional(),
	candidates: z.int().positive(),
});
// Durations are relative to admission, never timestamps from a private host.
const timing = z
	.object({
		queueMs: z.int().nonnegative(),
		runMs: z.int().nonnegative(),
		limitMs: z.int().positive(),
	})
	.refine((t) => t.queueMs + t.runMs <= t.limitMs)
	.optional();

export const deepJob = z.union([
	z.object({
		id: z.uuid(),
		timing,
		state: z.enum([
			'queued',
			'starting',
			'searching',
			'validating',
			'comparing',
			'cancelled',
			'failed',
			'expired',
		]),
	}),
	z.object({ id: z.uuid(), timing, state: z.literal('completed'), result }),
]);
export type DeepJob = z.infer<typeof deepJob>;

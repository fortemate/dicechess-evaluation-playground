// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { z } from 'zod';
import { turnRequest } from './turn.js';

const gap = z.number().min(-100).max(100);
const result = z.object({
	moves: turnRequest.shape.playedMoves.min(1),
	outcome: z.enum([
		'alternative_preferred',
		'played_preferred',
		'direction_changed',
		'uncertain',
		'below_threshold',
	]),
	selection: gap,
	confirmation: gap,
	interval: z.tuple([z.number(), z.number()]),
	candidates: z.int().positive(),
});
export const deepJob = z.union([
	z.object({
		id: z.uuid(),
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
	z.object({ id: z.uuid(), state: z.literal('completed'), result }),
]);
export type DeepJob = z.infer<typeof deepJob>;

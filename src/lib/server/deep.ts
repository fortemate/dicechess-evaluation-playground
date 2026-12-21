// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createConnection } from 'node:net';
import { z } from 'zod';
import { deepJob } from '$lib/contracts/deep.js';
import type { Comparison, ComparisonRequest } from '$lib/contracts/comparison.js';

const reply = z.union([deepJob, z.object({ error: z.enum(['busy', 'invalid', 'missing']) })]);
const statuses = { busy: 429, invalid: 422, missing: 404 };
export function socketRequest(path: string, payload: unknown): Promise<string> {
	return new Promise((resolve, reject) => {
		const socket = createConnection({ path });
		const chunks: Buffer[] = [];
		socket.setTimeout(3000, () => socket.destroy(new Error()));
		socket.on('error', reject);
		socket.on('data', (chunk: Buffer) => {
			// Up to three sets of tied leaders, each with a bounded path and paired estimates.
			if (socket.bytesRead > 16 * 1024) socket.destroy(new Error());
			else chunks.push(chunk);
		});
		socket.on('end', () => resolve(Buffer.concat(chunks).toString()));
		socket.end(JSON.stringify(payload) + '\n');
	});
}

const capacity = 128;
const perOwner = 8;
const lifetime = 300_000;

export class Reviews {
	private readonly stampKey = randomBytes(32);
	// Compare fresh evaluations without exposing the owner or retaining expired snapshots.
	// The stamp is never accepted as authorization to run a job.
	stamp(subject: string, input: ComparisonRequest, result: Comparison) {
		const profiles = result.profiles.map(({ model, status, leaderCount }) => ({
			model,
			status,
			leaderCount,
		}));
		return createHmac('sha256', this.stampKey)
			.update(JSON.stringify([subject, input, { ...result, profiles }]))
			.digest('base64url');
	}
	// Keep a bounded, short-lived copy of verified comparisons. Never accept browser scores.
	private entries = new Map<
		string,
		{ subject: string; expires: number; input: ComparisonRequest; result: Comparison }
	>();
	constructor(private send = socketRequest) {}
	remember(subject: string | undefined, input: ComparisonRequest, result: Comparison) {
		if (
			!process.env.DEEP_REVIEW_SOCKET ||
			!subject ||
			result.decision !== 'choice' ||
			result.rows.some((r) => r.kingCapture) ||
			result.profiles.some((p) => p.status !== 'ok') ||
			input.fen.split(' ').length !== 6
		)
			return;
		const now = Date.now();
		const owned: string[] = [];
		for (const [key, entry] of this.entries) {
			if (entry.expires <= now) this.entries.delete(key);
			else if (entry.subject === subject) owned.push(key);
		}
		// Never free space by evicting another owner's live ticket.
		if (owned.length >= perOwner || this.entries.size >= capacity) {
			if (!owned.length) return null;
			this.entries.delete(owned[0]);
		}
		const id = crypto.randomUUID();
		this.entries.set(id, { subject, input, result, expires: now + lifetime });
		return id;
	}
	async request(action: string, id: string, subject: string | undefined, headers: Headers) {
		const path = process.env.DEEP_REVIEW_SOCKET;
		if (!path || !z.uuid().safeParse(id).success) return { status: 404 };
		if (!subject || headers.get('x-deep-review') !== '1') return { status: 403 };
		const owner = createHash('sha256').update(subject).digest('hex');
		let payload: unknown = { action, id, owner };
		if (action === 'POST') {
			const entry = this.entries.get(id);
			if (!entry || entry.subject !== subject || entry.expires <= Date.now())
				return { status: 410 };
			payload = { action, owner, export: { input: entry.input, result: entry.result } };
		}
		try {
			const value = reply.parse(JSON.parse(await this.send(path, payload)));
			if ('error' in value) return { status: statuses[value.error] };
			if (action !== 'POST' && id !== value.id) return { status: 502 };
			return { status: action === 'POST' ? 202 : 200, value };
		} catch {
			return { status: 503 };
		}
	}
}

// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from 'node:crypto';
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
			if (socket.bytesRead > 8192) socket.destroy(new Error());
			else chunks.push(chunk);
		});
		socket.on('end', () => resolve(Buffer.concat(chunks).toString()));
		socket.end(JSON.stringify(payload) + '\n');
	});
}

export class Reviews {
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
		const id = crypto.randomUUID();
		this.prune();
		this.entries.set(id, { subject, input, result, expires: Date.now() + 300000 });
		return id;
	}
	private prune() {
		for (const [id, entry] of this.entries) {
			if (entry.expires > Date.now() && this.entries.size < 128) break;
			this.entries.delete(id);
		}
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

// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, it, expect, vi } from 'vitest';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { Reviews, socketRequest } from './deep.js';
import type { RequestEvent } from '@sveltejs/kit';
import { GET, DELETE, POST } from '../../routes/api/analysis/deep/[id]/+server.js';
import type { Comparison, ComparisonRequest } from '$lib/contracts/comparison.js';

const subject = 'subject';
const input = { fen: 'fixture w - - 0 1' } as ComparisonRequest;
const review = {
	decision: 'choice',
	profiles: [{ status: 'ok' }],
	rows: [{ kingCapture: false }],
} as Comparison;
const id = crypto.randomUUID();
const headers = new Headers({ 'x-deep-review': '1' });
afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

it('only issues short-lived tickets to the owner of a complete decision with clocks', async () => {
	const service = new Reviews();
	vi.stubEnv('DEEP_REVIEW_SOCKET', '');
	expect(service.remember(subject, input, review)).toBeUndefined();
	expect((await service.request('POST', id, subject, headers)).status).toBe(404);
	vi.stubEnv('DEEP_REVIEW_SOCKET', 'fixture');
	expect(service.remember(undefined, input, review)).toBeUndefined();
	expect(service.remember(subject, input, { ...review, decision: 'pass' })).toBeUndefined();
	expect(
		service.remember(subject, input, {
			...review,
			rows: [{ ...review.rows[0], kingCapture: true }],
		}),
	).toBeUndefined();
	expect(
		service.remember(subject, input, {
			...review,
			profiles: [{ ...review.profiles[0], status: 'ANALYSIS_BUSY' }],
		}),
	).toBeUndefined();
	expect(service.remember(subject, { ...input, fen: 'fixture w - -' }, review)).toBeUndefined();
	const ticket = service.remember(subject, input, review)!;
	expect((await service.request('POST', ticket, 'other', headers)).status).toBe(410);
	expect((await service.request('GET', id, undefined, headers)).status).toBe(403);
	expect((await service.request('GET', 'bad', subject, headers)).status).toBe(404);
	vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301000);
	expect((await service.request('POST', ticket, subject, headers)).status).toBe(410);
	for (let i = 0; i < 130; i++) service.remember(subject, input, review);
	expect((await service.request('POST', ticket, subject, headers)).status).toBe(410);
});

it('sends only server snapshots and rejects mismatched or invalid worker replies', async () => {
	vi.stubEnv('DEEP_REVIEW_SOCKET', 'fixture');
	const send = vi
		.fn()
		.mockResolvedValue(JSON.stringify({ id, state: 'queued', secret: 'private' }));
	const service = new Reviews(send);
	const ticket = service.remember(subject, input, review)!;
	expect(await service.request('POST', ticket, subject, headers)).toEqual({
		status: 202,
		value: { id, state: 'queued' },
	});
	expect(send).toHaveBeenCalledWith('fixture', {
		action: 'POST',
		owner: expect.stringMatching(/^[a-f0-9]{64}$/),
		export: { input, result: review },
	});
	expect((await service.request('GET', crypto.randomUUID(), subject, headers)).status).toBe(502);
	expect((await service.request('GET', id, subject, headers)).status).toBe(200);
	send.mockResolvedValueOnce('{"error":"busy"}').mockResolvedValueOnce('{"state":"completed"}');
	expect((await service.request('POST', ticket, subject, headers)).status).toBe(429);
	expect(await service.request('DELETE', id, subject, headers)).toEqual({ status: 503 });
});

it('authenticates all methods, bounds socket replies and handles a missing service', async () => {
	const dir = await mkdtemp('/tmp/review-');
	const path = dir + '/sock';
	const server = createServer({ allowHalfOpen: true }, (socket) => {
		socket.on('error', () => {});
		socket.once('data', (data) => {
			const msg = JSON.parse(data.toString());
			if (msg.wait) return socket.setTimeout(3500, () => socket.destroy());
			socket.end(msg.big ? 'x'.repeat(8193) : JSON.stringify({ id, state: 'cancelled' }));
		});
	});
	try {
		server.listen(path);
		await once(server, 'listening');
		vi.stubEnv('DEEP_REVIEW_SOCKET', path);
		vi.stubEnv('ENABLE_TURN_ANALYSIS', 'true');
		vi.stubEnv('ALLOW_DEV_AUTH_BYPASS', 'true');
		const event = (method: string, ip = '127.0.0.1', h = headers) =>
			({
				request: new Request('http://localhost/', { method, headers: h }),
				params: { id },
				getClientAddress: () => ip,
			}) as RequestEvent;
		for (const fn of [GET, DELETE, POST])
			expect((await fn(event('GET', '192.0.2.1'))).status).toBe(401);
		expect((await GET(event('GET', undefined, new Headers()))).status).toBe(403);
		expect((await POST(event('POST'))).status).toBe(410);
		expect(await (await DELETE(event('DELETE'))).json()).toEqual({ id, state: 'cancelled' });
		await expect(socketRequest(path, { big: true })).rejects.toThrow();
		await expect(socketRequest(path, { wait: true })).rejects.toThrow();
	} finally {
		server.close();
		await rmdir(dir);
	}
	await expect(socketRequest(path, {})).rejects.toThrow();
});

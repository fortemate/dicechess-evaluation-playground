// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { expect, it, vi, afterEach } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { createGateway } from '#lib/server/gateway.js';
import { INITIAL_FEN } from '#lib/position/model.js';
import { load } from '../../../+page.server.js';
import { POST } from './+server.js';

const input = {
	fen: INITIAL_FEN,
	dice: 'QQQ',
	ruleset: 'standard-dicechess-v1',
	profiles: ['standard-kcp'],
	playedMoves: [],
};
const event = (body: unknown = input, ip = '127.0.0.1') =>
	({
		request: new Request('http://localhost/api/analysis/turn', {
			method: 'POST',
			body: JSON.stringify(body),
		}),
		getClientAddress: () => ip,
	}) as RequestEvent;
const pass = {
	schemaVersion: 1,
	fen: INITIAL_FEN,
	dice: 'QQQ',
	sideToMove: 'w',
	decision: 'pass',
	pathsEvaluated: 0,
	positionsEvaluated: 0,
	rows: [],
	provenance: {
		modelId: 'fixture',
		modelSha256: 'a'.repeat(64),
		engineVersion: 'fixture',
		algorithm: 'test',
		featureSchema: 'test',
		evaluationProfile: 'standard-kcp',
		rulesetVersion: input.ruleset,
	},
};
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});
function enable() {
	vi.stubEnv('ENABLE_TURN_ANALYSIS', 'true');
	vi.stubEnv('ALLOW_DEV_AUTH_BYPASS', 'true');
	return createGateway()(true);
}
it('keeps the page and endpoint opt-in', async () => {
	vi.stubEnv('ENABLE_TURN_ANALYSIS', 'false');
	expect(load().turnsEnabled).toBe(false);
	expect((await POST(event())).status).toBe(404);
});
it('checks access, payloads, response identity and safe projection', async () => {
	const handler = enable();
	const fetcher = vi
		.fn()
		.mockResolvedValueOnce(
			Response.json({
				...pass,
				provenance: { ...pass.provenance, searchParameters: { hidden: 42 } },
			}),
		)
		.mockResolvedValueOnce(Response.json({}));
	vi.stubGlobal('fetch', fetcher);
	expect((await handler(event(input, '192.0.2.1'))).status).toBe(401);
	expect((await handler(event({ ...input, dice: 'Q' }))).status).toBe(422);
	expect(fetcher).not.toHaveBeenCalled();
	const response = await handler(event());
	expect(response.status).toBe(200);
	expect(response.headers.get('cache-control')).toBe('no-store');
	expect((await response.json()).provenance).toEqual(pass.provenance);
	expect(fetcher).toHaveBeenCalledExactlyOnceWith(
		expect.stringMatching(/\/api\/v1\/analysis\/turn$/),
		expect.objectContaining({ signal: expect.any(AbortSignal), body: expect.any(String) }),
	);
	expect((await handler(event())).status).toBe(500);
});
it('forwards safe typed errors only', async () => {
	const handler = enable();
	const codes = ['ILLEGAL_PLAYED_TURN', 'INVALID_DICE', 'INVALID_REQUEST'];
	const mock = vi.fn();
	vi.stubGlobal('fetch', mock);
	for (const code of codes) {
		mock.mockResolvedValueOnce(Response.json({ code, error: 'upstream detail' }, { status: 422 }));
		const response = await handler(event());
		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			code,
			error: expect.not.stringContaining('upstream'),
		});
	}
});

it('protects discovery and forwards only complete matching pinned responses', async () => {
	const handler = enable();
	const { GET } = await import('../profiles/+server.js');
	const profiles = [{ id: 'standard-kcp', version: 'fixture', sha256: 'b'.repeat(64) }];
	const req = { ...input, profiles };
	const review = {
		...pass,
		schemaVersion: 2,
		engineVersion: 'fixture',
		ruleset: input.ruleset,
		agreement: 'incomplete',
		profiles: [{ model: profiles[0], status: 'ok', elapsedMs: 1, leaderCount: 0 }],
	};
	const fetcher = vi
		.fn()
		.mockResolvedValueOnce(Response.json([]))
		.mockResolvedValueOnce(Response.json([{ ...profiles[0], privateField: 'secret' }]))
		.mockResolvedValueOnce(Response.json(pass))
		.mockResolvedValueOnce(Response.json(review));
	vi.stubGlobal('fetch', fetcher);
	expect((await GET(event(input, '192.0.2.1'))).status).toBe(401);
	expect((await GET(event())).status).toBe(500);
	expect(await (await GET(event())).json()).toEqual(profiles);
	expect(fetcher).toHaveBeenCalledWith(
		expect.stringMatching(/v2\/analysis\/profiles$/),
		expect.objectContaining({ method: 'GET' }),
	);
	expect((await handler(event(req))).status).toBe(500);
	expect((await handler(event(req))).status).toBe(200);
	expect(fetcher).toHaveBeenCalledWith(
		expect.stringMatching(/v2\/analysis\/turn$/),
		expect.objectContaining({
			body: JSON.stringify({
				ruleset: input.ruleset,
				profiles,
				fen: input.fen,
				dice: input.dice,
				playedMoves: [],
			}),
		}),
	);
});

it('renews eligible snapshots without exposing a different comparison under the original stamp', async () => {
	vi.stubEnv('DEEP_REVIEW_SOCKET', 'fixture');
	const handler = enable();
	const model = { id: 'standard-kcp', version: 'fixture', sha256: 'b'.repeat(64) };
	const req = {
		...input,
		fen: INITIAL_FEN + ' 0 1',
		dice: 'NPK',
		profiles: [model],
		playedMoves: ['e2e4', 'g1f3', 'e1e2'],
	};
	const mock = vi.fn();
	vi.stubGlobal('fetch', mock);
	async function submit(elapsedMs: number, engineVersion: string) {
		mock.mockResolvedValueOnce(
			Response.json({
				...req,
				schemaVersion: 2,
				engineVersion,
				sideToMove: 'w',
				decision: 'choice',
				pathsEvaluated: 68,
				positionsEvaluated: 23,
				agreement: 'incomplete',
				profiles: [{ model, leaderCount: 1, status: 'ok', elapsedMs }],
				rows: [
					{
						played: true,
						moves: req.playedMoves,
						scores: [{ id: model.id, score: 0.5, rank: 1, gapPP: 0 }],
						equivalentPaths: 1,
						otherPaths: [],
						kingCapture: false,
						threatRolls: 0,
					},
				],
			}),
		);
		const result = await handler(event(req));
		expect(result.status).toBe(200);
		return result.json();
	}
	const original = await submit(10, 'fixture');
	const fresh = await submit(40, 'fixture');
	expect(fresh.deepTicket).toBeTypeOf('string');
	expect(fresh.deepTicket).not.toEqual(original.deepTicket);
	expect(fresh.deepStamp).toBeTypeOf('string');
	expect(fresh.deepStamp).toBe(original.deepStamp);
	expect((await submit(10, 'changed')).deepStamp).not.toBe(original.deepStamp);
});

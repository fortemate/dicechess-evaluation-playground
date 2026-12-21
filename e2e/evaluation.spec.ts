// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

import { Buffer } from 'node:buffer';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { expect, test } from '@playwright/test';

const EVALUATOR_ORIGIN = 'http://127.0.0.1:8088';
const EVALUATOR_BEARER_TOKEN = 'e2e-evaluator-token';
const MODEL_ID = 'dicechess-v1-test';
const MODEL_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

interface TestTokenOptions {
	expired?: boolean;
	badAudience?: boolean;
	badIssuer?: boolean;
	sub?: string;
	email?: string;
}

async function fetchTestJwt(options?: TestTokenOptions): Promise<string> {
	const url = new URL(`${EVALUATOR_ORIGIN}/test/token`);
	if (options?.expired) url.searchParams.set('expired', 'true');
	if (options?.badAudience) url.searchParams.set('badAudience', 'true');
	if (options?.badIssuer) url.searchParams.set('badIssuer', 'true');
	if (options?.sub) url.searchParams.set('sub', options.sub);
	if (options?.email) url.searchParams.set('email', options.email);

	const res = await fetch(url.toString());
	if (!res.ok) {
		throw new Error(`Failed to fetch test JWT from fixture: ${res.status} ${res.statusText}`);
	}
	const json = (await res.json()) as { token: string };
	return json.token;
}

async function resetFixtureStats(): Promise<void> {
	const response = await fetch(`${EVALUATOR_ORIGIN}/test/reset`, { method: 'POST' });
	if (!response.ok) {
		throw new Error(`Failed to reset evaluator fixture stats: ${response.status}`);
	}
}

async function getEvaluationRequestCount(): Promise<number> {
	const response = await fetch(`${EVALUATOR_ORIGIN}/test/stats`);
	if (!response.ok) {
		throw new Error(`Failed to read evaluator fixture stats: ${response.status}`);
	}
	const payload = (await response.json()) as { evaluationRequestCount?: unknown };
	if (
		typeof payload.evaluationRequestCount !== 'number' ||
		!Number.isInteger(payload.evaluationRequestCount)
	) {
		throw new Error('Evaluator fixture returned invalid stats');
	}
	return payload.evaluationRequestCount;
}

function getAllFiles(dir: string): string[] {
	let results: string[] = [];
	try {
		const list = readdirSync(dir);
		for (const file of list) {
			const filePath = join(dir, file);
			const stat = statSync(filePath);
			if (stat && stat.isDirectory()) {
				results = results.concat(getAllFiles(filePath));
			} else {
				results.push(filePath);
			}
		}
	} catch {
		// Directory may not exist if build hasn't run
	}
	return results;
}

test.describe('E2E Playground Evaluation Acceptance Flow', () => {
	test.beforeEach(async () => {
		await resetFixtureStats();
	});

	test('completes single-model position-to-evaluation flow with provenance, edits without requests, and stale tracking', async ({
		page,
	}) => {
		const validToken = await fetchTestJwt({
			sub: 'acceptance-tester',
			email: 'tester@fortemate.com',
		});

		await page.setExtraHTTPHeaders({
			'cf-access-jwt-assertion': validToken,
		});

		const evaluateRequests: string[] = [];
		const recordedBrowserRequests: {
			url: string;
			headers: Record<string, string>;
			postData: string | null;
		}[] = [];

		page.on('request', (browserRequest) => {
			const url = browserRequest.url();
			recordedBrowserRequests.push({
				url,
				headers: browserRequest.headers(),
				postData: browserRequest.postData(),
			});
			if (url.includes('/api/evaluate') || url.includes('/api/v1/evaluate')) {
				evaluateRequests.push(url);
			}
		});

		await page.goto('/');

		// Verify initial page load and idle evaluation panel state
		await expect(page.getByRole('heading', { name: 'Evaluation Playground' })).toBeVisible();
		const fenInput = page.getByLabel('FEN', { exact: true });
		await expect(fenInput).toHaveValue('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
		await expect(
			page.getByText('No evaluation has been requested for this position.'),
		).toBeVisible();

		// Step 1: Import a custom FEN with mixed castling and multiple en-passant squares
		await fenInput.fill('8/8/8/8/8/8/8/K6k b qK e3a3 0 1');
		await page.getByRole('button', { name: 'Import' }).click();
		await expect(fenInput).toHaveValue('8/8/8/8/8/8/8/K6k b Kq a3e3');

		// Step 2: Stamp a black knight on b4 from the spare-piece palette
		await page.getByRole('button', { name: 'Black knight' }).click();
		await page.getByRole('gridcell', { name: 'b4, empty' }).click();
		await expect(fenInput).toHaveValue('8/8/8/8/1n6/8/8/K6k b Kq a3e3');

		// Step 3: Move the knight from b4 to c6 with the keyboard board
		await page.getByRole('button', { name: 'Move', exact: true }).click();
		await page.getByRole('gridcell', { name: 'b4, black knight' }).focus();
		await page.keyboard.press('Enter');
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('Enter');
		await expect(fenInput).toHaveValue('8/8/2n5/8/8/8/8/K6k b Kq a3e3');

		// Step 4: Change explicit side to move to White
		await page.getByRole('radio', { name: 'White' }).check();
		await expect(fenInput).toHaveValue('8/8/2n5/8/8/8/8/K6k w Kq a3e3');

		// Step 5: Toggle off Black queenside castling right
		await page.getByRole('checkbox', { name: 'Black queenside' }).uncheck();
		await expect(fenInput).toHaveValue('8/8/2n5/8/8/8/8/K6k w K a3e3');

		// Step 6: Update explicit en-passant target to c3
		const enPassantInput = page.getByLabel('En-passant target(s)');
		await enPassantInput.fill('c3');
		await page.getByRole('button', { name: 'Apply' }).click();
		const expectedFen = '8/8/2n5/8/8/8/8/K6k w K c3';
		await expect(fenInput).toHaveValue(expectedFen);

		// Verify that all board and position editor interactions produced zero evaluation requests
		expect(evaluateRequests).toHaveLength(0);

		// Step 7: Explicitly submit evaluation once
		const evaluateButton = page.getByRole('button', { name: 'Evaluate position' });
		await evaluateButton.click();

		// Step 8: Verify evaluation result heading, probability, perspective, latency, and full provenance
		await expect(page.getByRole('heading', { name: 'Evaluation complete' })).toBeVisible();
		await expect(page.locator('.probability')).toHaveText('52.0%');

		// Provenance is one click away, collapsed by default.
		const provenance = page.locator('details.provenance');
		await expect(provenance).not.toHaveAttribute('open', '');
		await provenance.locator('summary').click();
		await expect(provenance).toHaveAttribute('open', '');

		const perspectiveValue = page.locator('dt:text-is("Perspective") + dd');
		await expect(perspectiveValue).toHaveText('White to move');

		const latencyValue = page.locator('dt:text-is("Latency") + dd');
		await expect(latencyValue).toContainText('ms');

		const correlationIdCode = page.locator('dt:text-is("Correlation ID") + dd code');
		await expect(correlationIdCode).toHaveText(
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
		);

		const evaluatorVersionValue = page.locator('dt:text-is("Evaluator version") + dd');
		await expect(evaluatorVersionValue).toHaveText('0.1.0');

		const modelIdValue = page.locator('dt:text-is("Model") + dd');
		await expect(modelIdValue).toHaveText(MODEL_ID);

		const modelSha256Code = page.locator('dt:text-is("Model SHA-256") + dd code');
		await expect(modelSha256Code).toHaveText(MODEL_SHA256);

		const evaluatedFenCode = page.locator('dt:text-is("Evaluated FEN") + dd code');
		await expect(evaluatedFenCode).toHaveText(expectedFen);

		// Verify exactly ONE evaluation request occurred for this scenario
		expect(evaluateRequests).toHaveLength(1);

		// Step 9: Modify editor state post-evaluation and verify the stale result notice appears
		await page.getByRole('radio', { name: 'Black' }).check();
		await expect(fenInput).toHaveValue('8/8/2n5/8/8/8/8/K6k b K c3');
		await expect(page.locator('.stale-notice')).toHaveText(
			'The editor changed after this request. This result belongs to the submitted FEN below.',
		);
		await expect(evaluatedFenCode).toHaveText(expectedFen);

		// Step 10: Verify security boundaries (no evaluator credentials or private origin in browser requests, storage, or DOM)
		for (const req of recordedBrowserRequests) {
			expect(req.url).not.toContain(EVALUATOR_ORIGIN);
			expect(req.url).not.toContain('8088');
			expect(req.postData || '').not.toContain(EVALUATOR_BEARER_TOKEN);
			expect(req.postData || '').not.toContain(EVALUATOR_ORIGIN);
			for (const [key, value] of Object.entries(req.headers)) {
				expect(key.toLowerCase()).not.toContain('evaluator');
				expect(value).not.toContain(EVALUATOR_BEARER_TOKEN);
				expect(value).not.toContain(EVALUATOR_ORIGIN);
				expect(value).not.toContain('8088');
			}
		}

		const storageState = await page.evaluate(() => ({
			localStorage: JSON.stringify(localStorage),
			sessionStorage: JSON.stringify(sessionStorage),
			cookie: document.cookie,
		}));
		const storageJson = JSON.stringify(storageState);
		expect(storageJson).not.toContain(EVALUATOR_ORIGIN);
		expect(storageJson).not.toContain(EVALUATOR_BEARER_TOKEN);
		expect(storageJson).not.toContain('8088');

		const renderedHtml = await page.content();
		expect(renderedHtml).not.toContain(EVALUATOR_ORIGIN);
		expect(renderedHtml).not.toContain(EVALUATOR_BEARER_TOKEN);
		expect(renderedHtml).not.toContain('8088');

		// Verify client build assets contain no evaluator origin or bearer token
		const clientFiles = getAllFiles(resolve('build/client'));
		expect(clientFiles.length).toBeGreaterThan(0);
		for (const filePath of clientFiles) {
			const content = readFileSync(filePath);
			expect(content).not.toContain(Buffer.from(EVALUATOR_ORIGIN));
			expect(content).not.toContain(Buffer.from(EVALUATOR_BEARER_TOKEN));
		}

		expect(await getEvaluationRequestCount()).toBe(1);
	});

	test('renders stable typed-error path when authentication is rejected without contacting evaluator', async ({
		page,
	}) => {
		const expiredToken = await fetchTestJwt({
			expired: true,
			sub: 'expired-tester',
		});

		await page.setExtraHTTPHeaders({
			'cf-access-jwt-assertion': expiredToken,
		});

		const evaluateRequests: string[] = [];
		page.on('request', (browserRequest) => {
			const url = browserRequest.url();
			if (url.includes('/api/evaluate')) {
				evaluateRequests.push(url);
			}
		});

		await page.goto('/');
		await expect(page.getByRole('heading', { name: 'Evaluation Playground' })).toBeVisible();

		// Submit unauthenticated evaluation request
		await page.getByRole('button', { name: 'Evaluate position' }).click();

		// Verify typed error state in UI
		const errorCard = page.locator('.error-state[role="alert"]');
		await expect(errorCard).toBeVisible();
		await expect(errorCard.getByRole('heading', { level: 4 })).toHaveText('Evaluation rejected');
		await expect(
			errorCard.getByText('Invalid or missing authentication credentials'),
		).toBeVisible();
		await expect(errorCard.locator('.submitted-position code')).toHaveText(
			'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -',
		);

		// Verify exactly one browser request was made to /api/evaluate and failed
		expect(evaluateRequests).toHaveLength(1);
		expect(await getEvaluationRequestCount()).toBe(0);
	});
});

test('plays a legal turn on the board, submits once and replays the leader', async ({ page }) => {
	await resetFixtureStats();
	await page.setExtraHTTPHeaders({ 'cf-access-jwt-assertion': await fetchTestJwt() });
	await page.goto('/');
	const btn = (name: string) => page.getByRole('button', { name, exact: true });
	await btn('Analyze a turn').click();
	await expect(page.getByText('Playable dice', { exact: false })).toBeVisible();
	const submit = btn('Analyze turn');
	await expect(submit).toBeDisabled();
	const board = page.locator('.turn cg-board');
	const size = (await board.boundingBox())!.width / 8;
	for (const [file, rank] of [
		[4, 2],
		[4, 4],
	])
		await board.click({ position: { x: size * (file + 0.5), y: size * (8 - rank + 0.5) } });
	const draft = page.getByLabel('Moves in UCI');
	await expect(draft).toHaveValue('e2e4');
	await btn('Undo').click();
	await expect(draft).toHaveValue('');
	await draft.fill('e2e4 e4e5');
	await draft.press('Enter');
	await expect(page.getByRole('alert')).toContainText('not legal');
	await draft.fill('e2e4 g1f3 e1e2');
	await draft.press('Enter');
	await expect(submit).toBeEnabled();
	expect(await getEvaluationRequestCount()).toBe(0);
	await submit.click();
	await expect(page.getByText('68 legal paths · 23 distinct outcomes')).toBeVisible();
	await expect(page.getByRole('button', { name: /Played/ })).toContainText('#7');
	await expect(page.getByText('Different leaders')).toBeVisible();
	await expect(page.getByText('Your turn ranks first with 1 of 3 models.')).toBeVisible();
	await expect(page.locator('.labels span').nth(1)).toHaveText('Falcon B');
	await expect(page.getByRole('button', { name: /Played/ })).toContainText('12 / 216');
	await expect(page.getByRole('button', { name: /Played/ })).toContainText('#1');
	await page.getByRole('button', { name: /Leader/ }).click();
	await expect(page.getByText('b1c3 · e2e4 · e1e2')).toBeVisible();
	await btn('Before').click();
	await expect(page.getByText('Before turn')).toBeVisible();
	await btn('Next step').click();
	await expect(page.getByText('b1c3', { exact: true })).toBeVisible();
	await btn('After').click();
	await btn('Try again').click();
	await expect(draft).toHaveValue('');
	expect(await getEvaluationRequestCount()).toBe(1);
	await btn('Edit position').click();
	await expect(btn('Evaluate position')).toBeVisible();
});
test('handles a forced pass at mobile width and never grades it', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 820 });
	await page.setExtraHTTPHeaders({ 'cf-access-jwt-assertion': await fetchTestJwt() });
	await page.goto('/');
	await page.getByRole('button', { name: 'Analyze a turn' }).click();
	for (const i of [1, 2, 3]) await page.getByLabel('Die ' + i).selectOption('Q');
	await expect(page.getByText('Forced pass', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Analyze turn', exact: true }).click();
	await expect(page.getByText(/no decision to rank/)).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('invalidates an in-flight review on roll changes and recovers after rejection', async ({
	page,
}) => {
	await page.setExtraHTTPHeaders({ 'cf-access-jwt-assertion': await fetchTestJwt() });
	await page.goto('/');
	const btn = (name: string) => page.getByRole('button', { name, exact: true });
	await btn('Analyze a turn').click();
	const draft = page.getByLabel('Moves in UCI');
	const submit = btn('Analyze turn');
	const play = async (path: string) => {
		await draft.fill(path);
		await draft.press('Enter');
		await expect(submit).toBeEnabled();
	};
	await play('b1c3 e2e4 e1e2');
	await submit.click();
	await expect(page.getByRole('alert')).toContainText('Illegal played turn');
	await play('e2e4 g1f3 e1e2');
	// Hold a fully received body so that abort alone cannot prevent a stale commit.
	await page.evaluate(() => {
		const original = window.fetch;
		window.fetch = async (target, options) => {
			if (!String(target).endsWith('/api/analysis/turn')) return original(target, options);
			window.fetch = original;
			const response = await original(target, options);
			const json = await response.json();
			json.profiles[0].model.version = 'stale-review';
			response.json = () =>
				new Promise((resolve) => {
					window.addEventListener('release-review', () => resolve(json), { once: true });
					options?.signal?.addEventListener('abort', () => (document.body.dataset.aborted = 'yes'));
					document.body.dataset.held = 'yes';
				});
			return response;
		};
	});
	await submit.click();
	await expect(page.locator('body')).toHaveAttribute('data-held', 'yes');
	await page.getByLabel('Die 1').selectOption('Q');
	await expect(page.locator('body')).toHaveAttribute('data-aborted', 'yes');
	await expect(draft).toHaveValue('');
	await page.getByLabel('Die 1').selectOption('N');
	await expect(submit).toBeDisabled();
	await play('e2e4 g1f3 e1e2');
	await submit.click();
	await page.getByText('Models and versions').click();
	const model = page.getByText('standard-kcp · ' + MODEL_ID);
	await expect(model).toBeVisible();
	await page.evaluate(async () => {
		window.dispatchEvent(new Event('release-review'));
		await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
	});
	await expect(model).toBeVisible();
	await expect(page.getByText('standard-kcp · stale-review')).toHaveCount(0);
});
test('retains the original six-field FEN for a black turn and guards the draw boundary', async ({
	page,
}) => {
	await page.setExtraHTTPHeaders({ 'cf-access-jwt-assertion': await fetchTestJwt() });
	await page.goto('/');
	const btn = (name: string) => page.getByRole('button', { name, exact: true });
	const placement = '4k3/8/8/8/8/8/8/4K3 b - -';
	const load = async (counters: string) => {
		await page.locator('#position-fen').fill(placement + ' ' + counters);
		await btn('Import').click();
		await btn('Apply').click();
		await btn('Analyze a turn').click();
	};
	await load('97 42');
	await expect(page.getByRole('alert')).toContainText('draw boundary');
	await btn('Edit position').click();
	await load('4 42');
	for (const i of [1, 2, 3]) await page.getByLabel('Die ' + i).selectOption('Q');
	const outgoing = page.waitForRequest('**/api/analysis/turn');
	await btn('Analyze turn').click();
	expect((await outgoing).postDataJSON()).toMatchObject({
		fen: placement + ' 4 42',
		dice: 'QQQ',
		playedMoves: [],
	});
	await expect(page.getByText(/no decision to rank/)).toBeVisible();
});

test('retries the original path after replay, keeps the selection and compares a fresh attempt', async ({
	page,
}) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await page.setExtraHTTPHeaders({ 'cf-access-jwt-assertion': await fetchTestJwt() });
	await page.goto('/');
	const btn = (name: string) => page.getByRole('button', { name, exact: true });
	await btn('Analyze a turn').click();
	const draft = page.getByLabel('Moves in UCI');
	const path = 'e2e4 g1f3 e1e2';
	const submit = async () => {
		await draft.fill(path);
		await draft.press('Enter');
		await btn('Analyze turn').click();
	};
	await page.route(
		'**/api/analysis/turn',
		async (route) => {
			const response = await route.fetch();
			const data = await response.json();
			data.profiles[2].status = 'DEADLINE_EXCEEDED';
			data.profiles[2].leaderCount = 0;
			data.agreement = 'incomplete';
			for (const row of data.rows) row.scores.pop();
			await route.fulfill({ response, json: data });
		},
		{ times: 1 },
	);
	await submit();
	await expect(page.getByText('Comparison incomplete')).toBeVisible();
	await expect(page.getByText('2 of 3 models responded.')).toBeVisible();
	await expect(page.getByText(/Your turn ranks first/)).toHaveCount(0);
	await expect(page.getByText(/deadline exceeded/)).toBeVisible();
	await page.getByRole('button', { name: /Leader/ }).click();
	await btn('Before').click();
	await btn('Retry comparison').click();
	await expect(page.getByText('Different leaders')).toBeVisible();
	await expect(page.getByText('e2e4 · g1f3 · e1e2')).toBeVisible();
	await page.getByRole('checkbox', { name: 'Falcon B' }).uncheck();
	await expect(draft).toHaveValue(path);
	await btn('Analyze turn').click();
	await expect(page.getByText('Same leader')).toBeVisible();
	await btn('Try again').click();
	await expect(page.getByText('Same leader')).toHaveCount(0);
	await expect(page.getByRole('checkbox', { name: 'Falcon B' })).not.toBeChecked();
	await submit();
	await expect(page.getByText('Previous attempt · ' + path)).toBeVisible();
	await page.reload();
	await btn('Analyze a turn').click();
	await expect(page.getByRole('checkbox', { name: 'Falcon B' })).not.toBeChecked();
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

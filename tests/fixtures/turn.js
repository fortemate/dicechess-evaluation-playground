// SPDX-FileCopyrightText: 2026 Jegors Čemisovs
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Synthetic comparative scores for black-box and browser contract checks.
 * @param {string} body
 * @param {string} MODEL_ID
 * @param {string} MODEL_SHA256
 * @param {(code:number, data:unknown)=>void} respond
 */
export function turnFixture(body, MODEL_ID, MODEL_SHA256, respond) {
	const input = JSON.parse(body);
	const pass = input.dice === 'QQQ' && input.playedMoves.length === 0;
	if (!pass && (input.dice !== 'NPK' || input.playedMoves.join(' ') !== 'e2e4 g1f3 e1e2'))
		return respond(422, { code: 'ILLEGAL_PLAYED_TURN', error: 'fixture rejection' });
	return respond(200, {
		schemaVersion: 1,
		fen: input.fen,
		dice: input.dice,
		sideToMove: input.fen.split(' ')[1],
		decision: pass ? 'pass' : 'choice',
		pathsEvaluated: pass ? 0 : 68,
		positionsEvaluated: pass ? 0 : 23,
		rows: pass
			? []
			: [
					{ moves: input.playedMoves, played: true, score: 0.5, rank: 7, gapPP: 25 },
					{ moves: ['b1c3', 'e2e4', 'e1e2'], played: false, score: 0.75, rank: 1, gapPP: 0 },
				],
		provenance: {
			modelId: MODEL_ID,
			modelSha256: MODEL_SHA256,
			engineVersion: 'fixture',
			rulesetVersion: 'standard-dicechess-v1',
			evaluationProfile: 'standard-kcp',
			algorithm: 'fixture',
			featureSchema: 'fixture',
		},
	});
}

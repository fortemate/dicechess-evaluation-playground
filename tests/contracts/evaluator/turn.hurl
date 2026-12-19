POST {{EVALUATOR_ORIGIN}}/api/v1/analysis/turn
Content-Type: application/json
{}
HTTP 401

POST {{EVALUATOR_ORIGIN}}/api/v1/analysis/turn
Authorization: Bearer {{EVALUATOR_BEARER_TOKEN}}
Content-Type: application/json
{
  "ruleset":"standard-dicechess-v1",
  "fen":"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  "dice":"NPK",
  "playedMoves":["e2e4","g1f3","e1e2"],
  "profiles":["standard-kcp"]
}
HTTP 200
[Asserts]
jsonpath "$.schemaVersion" == 1
jsonpath "$.decision" == "choice"
jsonpath "$.sideToMove" == "w"
jsonpath "$.pathsEvaluated" == 68
jsonpath "$.positionsEvaluated" == 23
jsonpath "$.rows[0].played" == true
jsonpath "$.rows[0].moves[0]" == "e2e4"
jsonpath "$.rows[0].score" >= 0.0
jsonpath "$.rows[0].score" <= 1.0
jsonpath "$.rows[0].rank" >= 1
jsonpath "$.rows[0].gapPP" >= 0.0
jsonpath "$.provenance.modelId" == "{{EXPECTED_MODEL_ID}}"
jsonpath "$.provenance.modelSha256" == "{{EXPECTED_MODEL_SHA256}}"

POST {{EVALUATOR_ORIGIN}}/api/v1/analysis/turn
Authorization: Bearer {{EVALUATOR_BEARER_TOKEN}}
Content-Type: application/json
{"ruleset":"standard-dicechess-v1","fen":"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1","dice":"NPK","playedMoves":["e2e4"],"profiles":["standard-kcp"]}
HTTP 422
[Asserts]
jsonpath "$.code" == "ILLEGAL_PLAYED_TURN"

# Dice Chess Evaluation Playground

AGPL-licensed SvelteKit playground for interactively testing Dice Chess evaluation models. The deployed service is intended to remain protected even when the source repository is public. The MVP is tracked by [Epic #1](https://github.com/fortemate/dicechess-evaluation-playground/issues/1).

The repository provides the single-model MVP: an explicit Dice Chess position editor, a same-origin evaluator BFF, typed results and errors, immutable model provenance, and automated API, BFF, browser, and container checks.

## Security boundary

The browser application calls a server-side BFF on the same origin. Only the BFF may hold the evaluator credential or know its private origin. The evaluator must never be exposed directly to a browser, Cloudflare Tunnel hostname, public port, or LAN-accessible host port.

This repository contains the playground UI and BFF only. It does not contain the proprietary evaluator implementation, model weights or manifests, training assets, credentials, private service origins, or environment-specific Aurora and Cloudflare values. The generic build, installation, runtime configuration schema, and evaluator HTTP contract needed to operate the playground remain part of this source boundary. Publishing this source does not make a deployed playground anonymous or public.

## Board decision

The accepted [board-editor decision](docs/decisions/0001-board-editor.md) selects `@lichess-org/chessground@10.1.1` under its upstream `GPL-3.0-or-later` license. The editor is implemented independently; no proprietary `dicechess-analytics-ui` editor or FEN-building code is copied.

## Prerequisites

- [mise](https://mise.jdx.dev/)
- Docker with BuildKit for container checks

Node.js 26, Lefthook, Betterleaks, and actionlint are pinned through `mise.toml`. The current dependency graph uses the public npm registry only. Public-fork CI must not receive private-package credentials; adding a private `@fortemate/*` package requires a separate architecture and license review.

## Local development

```sh
mise install
mise run setup
mise run dev
```

`mise run setup` performs a reproducible `npm ci` and installs the repository Git hooks.

## Quality gates

```sh
mise run check                      # lint, format, types, workflow syntax, coverage, contract tests, build
mise run test:contracts:evaluator   # evaluator black-box contract gate
mise run test:e2e:install           # one-time local Chromium install
mise run test:e2e                   # fixture-backed adapter-node acceptance flow
mise run hook:run                   # full secret scan plus pre-commit jobs on tracked files
```

## Evaluator contract testing

The evaluator contract suite validates public liveness/readiness (`/health`, `/ready`), authentication rejection (missing and wrong bearer tokens on protected endpoints), `/version`, `/manifest`, invalid FEN handling, and position evaluation (`/api/v1/evaluate/position`) via Hurl.

```sh
mise run test:contracts:evaluator
```

By default, the task runs against a deterministic local fixture server. To test an external candidate (such as on Aurora), pass all four required configuration values via environment variables:

```sh
EVALUATOR_ORIGIN="https://evaluator.internal:8080" \
EVALUATOR_BEARER_TOKEN="your-token" \
EXPECTED_MODEL_ID="your-model-id" \
EXPECTED_MODEL_SHA256="your-64-hex-sha256" \
mise run test:contracts:evaluator
```

External mode fails before making a request if any required value is missing or if the expected digest is not exactly 64 hexadecimal characters. The origin and bearer token are passed to Hurl as secrets so that failure diagnostics redact them.

The pre-commit hook scans staged changes for secrets, formats supported staged files, and validates changed GitHub Actions workflows. The pre-push hook runs `mise run check`.

## Container

Build and test the production image:

```sh
mise run container:build
mise run container:smoke
```

The image build uses only public package sources and accepts no npm credential. The runtime image uses `node:26-trixie-slim`, runs as UID/GID `10001`, includes the applicable license notices, and exposes a dependency-free `GET /health` liveness endpoint on port `3000`.

## CI and image publishing

CI runs the canonical gate, the adapter-node Playwright flow, an amd64 container smoke, and a critical-vulnerability scan. Untrusted pull-request jobs have read-only source access and receive neither repository secrets nor private-package credentials.

After successful `main` CI, CD publishes an annotated amd64/arm64 image index with development and full-commit tags, but no `latest` or release tag, to:

```text
ghcr.io/fortemate/dicechess-evaluation-playground
```

Publishing first creates an explicitly untrusted `candidate-<sha>` tag. It validates the OCI index and its BuildKit provenance, scans both platform manifests with Trivy, and only then promotes the exact digest to development and full-commit tags. A failed gate may leave the candidate artifact, but it cannot create the promoted tags; only a digest from a successful run is eligible for deployment. Release tags remain a separate future workflow. CD does **not** deploy or restart anything on Aurora. Deployment will use a separately reviewed, human-approved, immutable image digest.

Repository visibility and GHCR package visibility are independent. Neither this source change nor image publication changes either visibility setting automatically.

## License and source

Copyright © 2026 Jegors Čemisovs.

Fortemate-authored code in this repository is licensed under the [GNU Affero General Public License version 3 only](LICENSE), identified as `AGPL-3.0-only`. CI/CD images embed a full Git commit and the running UI links to that exact source revision. A local build without a verified commit falls back to the repository overview and is not deployment evidence. Third-party components retain their own licenses and notices; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Every network user must be able to retrieve that corresponding source without charge. Until the repository is public, do not grant playground access to a tester who cannot follow the source link, unless the exact source is made available through another equivalent channel.

The `"private": true` package setting only prevents accidental publication to the npm registry; it does not limit the license grant or repository visibility.

The Fortemate name and mark (favicon, header mark) are trademarks and are not licensed with the sources; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and replace them when redistributing a modified playground.

This license applies only to material distributed from this repository. It does not grant access to or license the separately maintained evaluator implementation, model weights, model manifests, training data, credentials, private origins, or deployment secrets. The software is provided without warranty as described in the license.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Report vulnerabilities privately according to [SECURITY.md](SECURITY.md); do not publish sensitive reports in an Issue.

## Optional complete-turn review

Set `ENABLE_TURN_ANALYSIS=true` on the playground server to offer **Analyze a turn**. The mode and its gateway are disabled by default. Keep the existing Access and evaluator configuration. Enable this only with a compatible upstream. Unset the flag and restart to remove the mode independently of position evaluation.

Start with one king of each color in the editor. Choose three dice, then play the complete turn on the board or enter space-separated UCI moves. Undo and reset work locally. The browser loads the public rules engine in a worker on entering this mode. It follows the original legal-turn tree and preserves imported counters for review. A four-field input assumes fresh counters. Static review declines positions close to a draw by the halfmove clock.

The protected gateway loads pinned models from `GET /api/analysis/profiles` when the tab opens. This requires an upstream supporting `/api/v2/analysis/profiles` and `/api/v2/analysis/turn`. All configured models start selected, with Falcon v2 first when available. The browser remembers selected profile IDs locally and reloads their current identities from discovery. Discovery does not run inference.

**Analyze turn** makes one same-origin `POST /api/analysis/turn`. The server validates the path and ranks distinct outcomes for the original mover. Each column gives the rank, static score and gap to that model's leader in percentage points. The count under each turn covers all 216 possible opponent rolls. A forced pass has no rank. The gateway still accepts the original v1 request with a single string profile.

The review distinguishes support for the played turn (ties included) from agreement on a leader. An incomplete comparison shows the models that responded. Exact wins take priority over static assessments. For a threatened outcome, **Show a possible capture** uses the local rules engine to find a roll and a legal reply. This example does not predict the next roll.

Select a row to replay the turn. Expand the shortlist for additional alternatives. Retry an incomplete comparison to evaluate the original submission again. **Try again** hides the recommendations until a new turn is submitted. The previous attempt stays in memory for the same position and dice. Changing a model preserves the move and clears its review. **Copy JSON** includes the position, moves, model identities and results. Treat the export as private game data.

**Check deeper** appears for a complete choice with both FEN counters and no immediate king capture when the server has a private review worker configured. The gateway retains a bounded set of short-lived verified comparisons in memory. An authenticated owner can submit a ticket once the static review is visible, follow the search stages and cancel an active or queued job. Leaving the review requests cancellation. A lost connection can be retried with **Refresh status**. Search failure leaves the static rows available. The final comparison reports the alternative minus the played turn in percentage points on separate selection and confirmation samples.

When the worker supplies timing, **Queue** shows time waiting for a slot, **Calculation** shows time in the slot, and **Total** includes both. Timings come from the server with each status update. An existing job keeps its original clock when rejoined. A calculation can reach its own time limit before the overall deadline. An older worker can still report stages without separate timers.

A timed-out job leaves the static rows visible. **Retry deep review** verifies the original turn again and submits a fresh ticket only if the owner and comparison still match. No search restarts in the background. If the queue is full, retry later. Changing the account or the verified result requires a new analysis.

Each owner can replace only their own live tickets. When all slots belong to other owners the static comparison remains available and **Restore review** can retry admission. Submitting a stale ticket triggers a fresh comparison of the original input and pinned profiles. A process-local stamp binds the owner, position, played turn, engine, models and stable result fields. If the stamp matches, press **Check deeper** again to submit the renewed ticket. Changed results or a gateway restart require a new analysis. Neither tickets nor stamps appear in **Copy JSON**.

This option is off by default. Set the server-only `DEEP_REVIEW_SOCKET` to an access-restricted Unix socket shared with the worker. Use a single gateway instance or sticky routing. The worker receives one newline-delimited JSON request per connection. POST carries a pseudonymous owner and the verified export. GET and DELETE carry the same owner and the job ID. The worker must enforce ownership, deadlines and admission independently. Only the validated public job status and result reach the browser. The service and its artifacts are maintained separately.

The default Hurl fixture covers turn review. For external contract checks, set `ENABLE_TURN_ANALYSIS=true` alongside the four existing evaluator settings to include `tests/contracts/evaluator/turn.hurl`. Browser tests use synthetic scores.

When a worker provides direct comparisons, **Against static leaders** shows the tested alternative against the returned first-ranked turns for each selected model. If the primary comparison favours the played turn, that turn becomes the reference instead. A positive gap favours the reference. Each pair uses fresh matched samples and reports an interval for the second sample. Equivalent positions are marked as such, and a partial set of tied leaders is labelled. An inconclusive primary comparison remains inconclusive even if the tested alternative beats an individual leader.

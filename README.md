# Blast-Radius Release Gatekeeper

**Know whether a Jira release is safe to ship, from the engineering context you already have.**

Release Gatekeeper is an Atlassian Forge app. It assesses every Jira release (fix version) against connected engineering context: blocking dependencies, pull requests, builds, deployments, vulnerabilities, component ownership and health, and runbooks. It returns a **deterministic 0–100 risk score**, an explainable **Go/No-Go** recommendation and a remediation plan. The same engine powers the Jira UI, a **Rovo agent and skill**, and **MCP tools** for Claude Code and Cursor. Decisions are recorded in an append-only audit trail.

> Built for Codegeist 2026 · Apps for Software Teams. Runs entirely on Atlassian Forge: no external servers, no egress, read-only scopes.

## Features

| | |
|---|---|
| **Release dashboard** (Jira project page) | Every release with verdict, risk score and level, blockers, evidence coverage, confidence, last assessment and latest decision. Search, verdict filters, include-released toggle, refresh, "assess all", onboarding |
| **Release detail** | Gauge, verdict and reasons, confidence, coverage, freshness, risk trend, "what changed" delta, key signals. Tabs: **Findings** (confirmed blockers / potential risks / evidence gaps), **Remediation plan**, **Evidence** (coverage per source plus every work item, link, PR, deployment, build, vulnerability, component and runbook), **Score breakdown**, **Decisions** |
| **Explainable findings** | Each finding states what was discovered, why it matters, which entities are affected and the next step, with provenance and points |
| **Issue panel** | A work item's contribution to its release's risk (points, share, rank), its findings, blocking relationships, components and linked PRs, deployments, builds and vulnerabilities |
| **Deterministic scoring** | Explicit weights, severity multipliers, per-category caps, gates, cross-source de-duplication, confidence, evidence coverage and freshness. Missing data is never treated as safe |
| **Go/No-Go audit** | Record Go or No-Go with a justification. Entries are append-only, keep the actor, time, channel (Jira or agent) and assessment snapshot, and flag overrides of the recommendation |
| **Rovo** | *Release Gatekeeper* agent plus the `release-readiness-audit` skill, backed by six deterministic actions |
| **MCP** | `rovo:mcp` server exposing `analyze_release_blast_radius`, `get_release_readiness_report`, `check_runbook_freshness`, `record_release_decision`, `list_releases`, `get_issue_release_risk` |
| **Demo workspace** | A synthetic, clearly labelled Payments Platform project: v2.4.0 is **No-Go**, v2.5.0 is **Go**. Includes one-click simulated remediation and reset |

## Architecture

```
Jira project page ─┐
Jira issue panel ──┤── resolvers ─┐
Rovo agent/skill ──┤              ├── GatekeeperService ── deterministic engine (src/core)
MCP clients ───────┘── actions ───┘          │
                                             ├── Forge KVS (cache, audit trail, settings)
                                             └── context providers
                                                   ├── demo (synthetic, labelled)
                                                   └── live, as the user: Jira REST · Teamwork Graph · Confluence CQL
```

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · Decisions: [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md) · Integration status: [docs/INTEGRATION_STATUS.md](docs/INTEGRATION_STATUS.md)

### How the score works
`points = category weight × severity multiplier` → per-category cap → sum, clamped to 100. Gates (critical blocker, critical vulnerability, failed production deployment) force **No-Go**. Insufficient evidence (coverage or confidence below 60%, or work items/dependencies unverified) forces **Needs investigation** even if the score is low. Remediation impact is computed by re-scoring without each finding. Full policy: [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md#td-2-transparent-capped-additive-scoring).

## Prerequisites

* Node.js **≥ 22.23.4** (Forge CLI 16 requirement). Node 22.23.3 can run tests and builds, but not the CLI.
* An Atlassian account and a Jira Cloud site where you are an admin. For Rovo and MCP, use a site with Rovo, for example a Forge demo site (`forge site provision`).
* Forge CLI: `npm install -g @forge/cli@latest` (also available locally as `npx forge`).

## Install and run

```bash
npm install
npm run verify          # typecheck, lint, 173 tests, security scan, UI build, manifest validation, Forge bundle check
```

### Deploy

```bash
forge login                                  # or set FORGE_EMAIL / FORGE_API_TOKEN
forge register "Release Gatekeeper"          # writes the real app.id into manifest.yml
npm run build                                # builds the Custom UI into static/gatekeeper/build
forge deploy                                 # development environment
forge install --site <your-site>.atlassian.net --product jira
forge install --site <your-site>.atlassian.net --product confluence   # optional: runbook checks
```

For a Rovo-enabled sandbox: `forge site provision`, then `forge install --demo-site`.

For judges: `forge deploy -e production`, then create a **Sharing** installation link in the Developer console (app → Distribution).

### Configuration

* Policy settings (thresholds, runbook label, decision permission): **Release Gatekeeper → How scoring works → Policy settings** (Jira admins).
* Optional Teamwork Graph persisted queries for vulnerabilities and builds: `npm run twg:queries`, then `forge variables set TWG_QUERY_KEY_VULNERABILITIES <key>` and `TWG_QUERY_KEY_BUILDS`.
* Optional live sandbox data: `npm run seed:sandbox` (dry run; add `-- --apply` to create data in a Jira project you administer). Not yet run against a live site. See the admin guide.
* Full guide: [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md).

## Development

```bash
npm run dev:ui          # browser preview at http://localhost:5173/#/demo (real engine and demo workspace, no Forge needed)
                        # add ?module=panel for the issue panel
npm test                # Vitest: backend (node) and UI (jsdom) projects
npm run lint && npm run typecheck
npm run forge:bundle-check   # bundles src/ with the Forge CLI's own webpack/ts-loader bundler
npm run manifest:validate    # validates manifest.yml with @forge/manifest (offline)
npm run security:scan        # secrets, egress, asApp usage, unsafe HTML
```

Project layout:

```
src/core            deterministic engine (pure functions)
src/models          shared data contracts
src/integrations    demo + live context providers (Jira, Teamwork Graph, Confluence)
src/service         GatekeeperService (single orchestration layer)
src/storage         Forge KVS + in-memory stores, repositories
src/security        validation, errors, access control
src/resolvers       Custom UI resolver handlers
src/actions         Rovo/MCP action handlers
static/gatekeeper   React Custom UI (Vite)
rovo/               agent prompt and release-readiness-audit skill
test/               backend tests; UI tests live next to the UI source
```

## Testing

173 automated tests:

* **Scoring scenarios**: critical vulnerability, blocking issues, multiple risks with caps and clamping, missing evidence, healthy release, remediation with delta, determinism under input reordering, cross-source de-duplication, time-based confidence decay.
* **Unit tests**: confidence, coverage, recommendations (counterfactual impact with caps), normalisation, hashing.
* **Integration tests**: Jira, Teamwork Graph and Confluence adapters (pagination, errors in HTTP 200, partial data, 429 back-off, 403/404/500, unsafe URLs, CQL injection), storage (append-only audit, concurrent writers, per-user isolation, TTL, very large assessments split across values), service (including work items added after the cached assessment), resolvers and actions (including one score across UI, Rovo and MCP).
* **Security tests**: input validation, LLM-input handling, identity taken only from the platform context, no internal error leakage.
* **UI tests** (jsdom against the real engine): loading, error, empty, assessment, remediation, decision history and override acknowledgement, score breakdown, issue panel.

## Rovo setup

The agent and skill ship with the app. On a Rovo-enabled site, open Rovo Chat and pick **Release Gatekeeper**. Try "Is v2.4.0 in the demo workspace safe to deploy?". Prompt: [rovo/agent/prompt.md](rovo/agent/prompt.md). Skill: [rovo/skills/release-readiness-audit/SKILL.md](rovo/skills/release-readiness-audit/SKILL.md).

## MCP setup

1. Admin: **Atlassian Administration → Apps → Sites → *site* → Connected apps → Release Gatekeeper → Tools**, and enable the tools (off by default).
2. Claude Code: `claude mcp add --transport http release-gatekeeper https://mcp.atlassian.com/forge/<APP_ID_UUID>`, then `/mcp` to complete OAuth.
3. Cursor (`.cursor/mcp.json`): `{ "mcpServers": { "release-gatekeeper": { "url": "https://mcp.atlassian.com/forge/<APP_ID_UUID>" } } }`

Tools run with the calling user's permissions. See [docs/JUDGE_SETUP.md](docs/JUDGE_SETUP.md).

## Judges and demo

* Judge installation and walkthrough: [docs/JUDGE_SETUP.md](docs/JUDGE_SETUP.md)
* 5-minute demo script: [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md)
* Devpost copy and checklist: [docs/COMPETITION_SUBMISSION.md](docs/COMPETITION_SUBMISSION.md)

## Known limitations

Live component health is unavailable to a Jira-installed Forge app, so it is demonstrated with demo data. `app.rovo` metadata is blocked by the current CLI schema. Teamwork Graph and Rovo MCP are in Preview. The app has not yet been deployed to a live site. Full list: [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).

## License

MIT

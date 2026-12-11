<div align="center">

<img src="static/gatekeeper/public/icon.svg" width="64" height="64" alt="" />

# Shipworthy

### Is this release worthy of shipping?

**An evidence-bound Go/No-Go for every Jira release: its risk, its blast radius and the shortest path to Go.<br/>One deterministic engine, in Jira, in Rovo and in your IDE over MCP.**

![Built on Atlassian Forge](https://img.shields.io/badge/built_on-Atlassian_Forge-0C66E4)
![Rovo agent and skill](https://img.shields.io/badge/Rovo-agent_%2B_skill-6E5DC6)
![MCP server](https://img.shields.io/badge/MCP-9_tools-1F845A)
![Teamwork Graph](https://img.shields.io/badge/Teamwork_Graph-API-0055CC)
![277 automated tests](https://img.shields.io/badge/tests-277-1F845A)
![MIT license](https://img.shields.io/badge/license-MIT-44546F)

[**Open the browser demo**](https://warhawkadi.github.io/shipworthy/#/demo) · [Try it in Jira](#try-it-in-two-minutes) · [How it decides](#how-shipworthy-decides) · [Judge setup](docs/JUDGE_SETUP.md) · [Architecture](docs/ARCHITECTURE.md)

</div>

![Release v2.4.0 in Shipworthy: No-Go at risk 91 (Critical) because of a critical CVE and two open blockers, with 100% confidence and evidence coverage, key signals, and the Copy brief, Record decision and Re-assess actions](docs/images/release-overview.png)

<sub>Screenshots show the built-in demo workspace in the local preview, which runs the same engine as the deployed app.</sub>

> Built for **Codegeist 2026 · Apps for Software Teams**. Runs entirely on Atlassian Forge: no external servers, no egress, read-only scopes, and every product read made as the signed-in user.

## Why

Every release ends with the same question: *is it safe to ship?* The answer is scattered across blocking links, pull requests, pipelines, security scanners, service ownership and runbooks. Teams settle it in a meeting, with a checklist nobody maintains. AI summaries make it worse in quieter ways: they do arithmetic nobody can check, they read a disconnected integration as "nothing wrong", and they let "if we fix this" sound like "it is fixed".

Shipworthy reads the engineering context your teams already connect to Jira and turns it into a decision you can defend.

## What it does

| | |
|---|---|
| **Go/No-Go verdict** | A deterministic 0–100 risk score and one of four verdicts (**Go**, **Go with conditions**, **Needs investigation**, **No-Go**), shown with confidence, evidence coverage and freshness |
| **Explainable findings** | Every point is traceable: what was found, why it matters, what is affected, the next step, the source and the points it adds |
| **Blast radius** | An interactive map of everything the release touches and of the blockers reaching in from outside it, with an equivalent keyboard-accessible text view |
| **Path to Go and what-if** | A remediation plan ordered by exact score reduction, the projected verdict after each step, and a live what-if that re-scores any set of fixes |
| **Fastest way to ship** | The exact minimum-effort and minimum-step fix plans to reach Go with conditions or Go, plus **Fix-vs-Descope** trade-offs. For v2.4.0: fixing everything takes three fixes, while moving PAY-201 and PAY-202 to the next version lets one fix ship the other ten work items as Go with conditions |
| **Honest uncertainty** | When sources are unverified, the score comes with a risk interval from what is verified to what the unverified sources could still add, instead of one falsely precise number |
| **Fair attribution** | Exact Owen–Shapley values split the risk across categories and work items even when caps and the 100-point clamp bind, so each work item's share is defensible |
| **Dependency intelligence** | Multi-hop blocking chains, circular-blocking detection, cascade-risk bounds, structural chokepoints and the release's bus factor |
| **Work-item risk** | A Jira issue panel that shows each work item's share of its release's risk |
| **Verifiable decisions** | Go or No-Go with a justification, append-only, bound to the reviewed assessment and the SHA-256 digest of its in-toto/SLSA readiness certificate, and chained into an RFC 9162 Merkle log that anyone can re-verify offline |
| **Readiness brief** | One click copies a Markdown brief (verdict, blockers, path to Go, owners, decision) for a Confluence page, a Jira comment or a pull request |

It checks open blocking dependencies, unmerged pull requests, failed builds and deployments, vulnerabilities, component ownership and health, missing or stale runbooks, unfinished scope and missing evidence.

## Five guarantees

A dashboard shows a number. A release decision has to hold up afterwards. These five rules are what make the difference, and each one is enforced in code:

| | Guarantee | How it is enforced |
|---|---|---|
| 1 | **Same evidence, same score, everywhere** | One pure engine ([`src/core`](src/core)) sits behind the Jira UI, the Rovo agent and the MCP tools. [A test](test/actions/actions.test.ts) asserts that all three report the same score |
| 2 | **Missing evidence never looks safe** | Every source reports *complete*, *nothing linked*, *partial*, *not configured*, *unavailable* or *error*. Gaps lower confidence, and too little evidence forces **Needs investigation** even when the score is low. A source an admin marks as optional stops lowering confidence but is still shown as unverified |
| 3 | **A projection is never a verdict** | Path to Go and what-if re-score with the same engine, caps included, and are labelled as projections on today's evidence. Only a re-assessment changes the verdict |
| 4 | **A decision is bound to what was reviewed** | If the score, verdict or evidence changes while the decision form is open, the server rejects the decision and asks for a review of the new assessment. Each decision is chained into an RFC 9162 Merkle log, so an edited entry no longer matches proofs exported earlier, and [`scripts/verify-certificate.mjs`](scripts/verify-certificate.mjs) re-checks an exported bundle with Node's own crypto |
| 5 | **The AI explains; it never calculates** | The agent may only state numbers returned by the app's actions, must label demo data, and records a decision only on the user's explicit words |

## Tour

### Every release at a glance

![Shipworthy release dashboard: v2.4.0 is No-Go with risk 91 Critical and 3 blockers; v2.5.0 is Go with risk 4 Low; both at 100% evidence coverage and confidence](docs/images/dashboard.png)

### Findings that show their work

![A confirmed blocker: critical vulnerability CVE-2026-31337 in refunds-api, with what was found, why it matters, the affected entities, the next step, its source and +28 points](docs/images/findings.png)

### Blast radius

![Blast-radius map of v2.4.0: the release at the centre with risk 91, four components coloured by health, twelve work items sized by their share of the risk, and the external blockers PLAT-88 and PAY-231 shown as red diamonds](docs/images/blast-radius-map.png)

Components are coloured by health, work items are sized by their share of the risk, and the red diamonds are open blockers outside the release. Hover or focus a node to trace its connections, or select a work item to open its risk view.

Below the map, **graph intelligence** follows blocking chains up to three hops: a cascade-risk interval, the strongest propagation paths, structural chokepoints, change dispersion and the release bus factor.

![Graph intelligence for v2.4.0: cascade risk 59%–92%, 1-hop propagation with no dependency cycles, moderate change dispersion, a release bus factor of 5, the strongest propagation paths and the structural chokepoints](docs/images/graph-intelligence.png)

### Path to Go and what-if

![Path to Go: steps 1–3 reach Go with conditions at projected risk 23 and steps 1–5 reach Go at projected risk 5; with steps 1–3 selected the what-if shows risk 91 → 23, No-Go → Go with conditions](docs/images/path-to-go.png)

Steps 1–3 reach **Go with conditions** (91 → 23) and steps 1–5 reach **Go**. Every step is re-scored cumulatively, so per-category caps hold: fixing both capped blockers removes more than their individual reductions added together.

### The fastest way to ship

![Optimal recourse for v2.4.0: the minimum-effort plan to Go with conditions is 3 steps at effort 19 and to Go is 5 steps at effort 28; the Fix-vs-Descope table shows that descoping PAY-201 and PAY-202 leaves a single fix, Patch CVE-2026-31337, to ship 10 of 12 work items](docs/images/recourse.png)

An exact search finds the cheapest fix plans, and each plan is checked to be irredundant: dropping any step misses the target. The Fix-vs-Descope table shows what moving work to the next version saves. Descoping PAY-201 and PAY-202 and then patching the CVE takes v2.4.0 to **Go with conditions at 15** while shipping 10 of 12 work items.

### Decisions you can verify

![The Decisions tab: a recorded No-Go with its justification, marked Merkle chained, above a verified RFC 9162 transparency log with its Merkle root and readiness-certificate digest, and a Copy VSA proof button](docs/images/audit-trail.png)

### Risk on every work item

<table>
<tr>
<td width="400"><img src="docs/images/issue-panel.png" width="380" alt="Release risk issue panel for PAY-201: +33.1 points, 36% of release risk, rank 1 of 9 work items, with its three risks, blocking relationships, impacted component and engineering context" /></td>
<td>

The **Release risk** issue panel tells anyone working on `PAY-201` that it adds **33.1 points**, **36%** of v2.4.0's risk, and ranks **1st of 9** work items, and why: an open blocker, an unmerged pull request and a critical CVE.

Release risk stops being one manager's spreadsheet and becomes a signal on every work item.

</td>
</tr>
</table>

## One engine, three ways in

| Surface | Forge modules | What you get |
|---|---|---|
| **Jira** | `jira:projectPage`, `jira:issuePanel` | Release dashboard, release detail with six tabs, the issue panel and admin policy settings |
| **Rovo** | `rovo:agent`, `rovo:skill`, `action` | The *Shipworthy* agent and the `release-readiness-audit` skill, backed by nine deterministic actions |
| **MCP** | `rovo:mcp` | The same nine tools in Claude Code, Cursor or any MCP client, run with the caller's permissions |

| Tool | Answers |
|---|---|
| `list_releases` | Which releases exist and how each one last scored |
| `analyze_release_blast_radius` | Fresh evidence, score, verdict, blockers, impacted components and work items ranked by risk |
| `get_release_readiness_report` | The full report: verdict, findings, score breakdown, plan, trend and decisions |
| `simulate_release_fixes` | What-if: re-scores any set of fixes with the same engine and records nothing |
| `optimize_release_plan` | The fastest way to ship: minimum-effort and minimum-step fix plans and Fix-vs-Descope trade-offs |
| `check_runbook_freshness` | Missing or stale runbooks for each changed component |
| `get_issue_release_risk` | One work item's contribution to its release's risk |
| `record_release_decision` | An append-only Go/No-Go with justification, only when the user explicitly asks |
| `verify_audit_trail` | Verifies the decision log and returns its Merkle checkpoint, inclusion and consistency proofs and the readiness certificate |

Ask the Rovo agent *"What if we fix PAY-231 and the CVE?"* and it calls `simulate_release_fixes`: v2.4.0 goes from 91 to 45 and stays **No-Go**, because PLAT-88 still blocks PAY-202. Those are the same numbers as step 2 of the remediation plan on the Jira page, because they come from the same engine.

Connect Claude Code with `claude mcp add --transport http shipworthy https://mcp.atlassian.com/forge/f53a123a-592d-4df4-8a84-c22536d07abf`, then run `/mcp`. Cursor and other clients: [docs/JUDGE_SETUP.md](docs/JUDGE_SETUP.md#4-mcp-from-claude-code-or-cursor-optional).

## How Shipworthy decides

1. Each finding earns `category weight × severity multiplier` points (critical 1.0, high 0.7, medium 0.4, low 0.15).
2. Points are capped per category, then summed and clamped to 100.
3. The verdict is evaluated in this order:
   * **No-Go**: a gate fires (a critical blocking dependency, a critical open vulnerability, or a failed or rolled-back production deployment), or the score is 60 or more.
   * **Needs investigation**: work items or dependencies could not be verified, or evidence coverage or confidence is below 60%.
   * **Go with conditions**: any high-severity finding, or a score of 20 or more.
   * **Go**: otherwise.

<details>
<summary><b>Category weights and caps</b></summary>

| Category | Weight | Cap |
|---|---|---|
| Security vulnerabilities | 28 | 40 |
| Open blocking dependencies | 22 | 40 |
| Failed deployments and builds | 18 | 30 |
| Unhealthy components | 14 | 20 |
| Unmerged pull requests | 12 | 24 |
| Unfinished release scope | 10 | 15 |
| Missing runbooks | 10 | 15 |
| Missing component ownership | 8 | 10 |
| Stale documentation | 8 | 10 |
| Missing evidence | 6 | 15 |

Evidence coverage weights each source (work items 20, dependencies 15, pull requests 15, vulnerabilities 15, deployments 12, components 10, documentation 8, builds 5). Confidence combines evidence strength and freshness: *nothing linked* earns reduced credit, and evidence older than an hour, a day and a week is discounted to 90%, 75% and 50%.

</details>

Jira admins set the thresholds, the runbook label, the permission needed to record decisions and the **optional evidence sources** on **Shipworthy → How scoring works → Policy settings**. Each distinct policy gets its own version, recorded with every assessment, so earlier results stay reproducible.

**Optional evidence sources.** With strict evidence rules, a team without CI connected to Jira could never reach Go. Lowering the confidence bar would hide every gap, so admins mark individual sources optional instead. Only *not configured* and *nothing linked* are waived. Anything the source reports still scores and gates, errors and partial results still count, and the waiver is versioned and shown on the Evidence tab, in the brief and to the agent ([TD-4a](docs/TECHNICAL_DECISIONS.md#td-4a-optional-evidence-sources-are-an-explicit-versioned-waiver)).

The reasoning behind each rule: [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md).

## Built on Atlassian

| Platform capability | How Shipworthy uses it |
|---|---|
| **Forge** (Node 22, arm64) | Two Jira modules, nine `action` modules and ten functions, plus a React 19 Custom UI. No external servers, no egress, read-only scopes. Atlassian reports the deployed version as eligible for the Runs on Atlassian program |
| **Teamwork Graph API** | Pull requests and deployments linked to each work item through curated queries; vulnerabilities and builds through persisted Cypher queries. Called as the user with granular `read:graph:*` scopes, with Relay pagination, handling of errors inside HTTP 200 responses, partial-result reporting and 429 back-off |
| **Rovo** | An agent, a reusable skill (`SKILL.md` with reference files) and the nine actions |
| **Atlassian MCP** | A `rovo:mcp` server over the same actions |
| **Jira REST** | Versions, enhanced JQL search, issue links, components and permission checks |
| **Confluence** | Runbook discovery with CQL, through the optional Confluence connection |
| **Forge KVS** | An assessment cache versioned by policy and evidence configuration, the hash-chained decision log and settings |

Every product read uses `asUser()` and there is no `asApp()` fallback, so nobody sees evidence through Shipworthy that they could not open in Jira.

```mermaid
flowchart LR
  JP[Jira project page] --> R[Resolvers]
  IP[Jira issue panel] --> R
  RA[Rovo agent and skill] --> A[Actions]
  MCP[MCP clients] --> A
  R --> S[Service layer]
  A --> S
  S --> E[Deterministic engine]
  S --> K[(Forge KVS)]
  S --> P[Context providers]
  P --> D[Demo workspace]
  P --> L[Live, as the user: Jira REST, Teamwork Graph, Confluence CQL]
```

## Try it in two minutes

**Judges** install with the **[installation link](https://developer.atlassian.com/console/install/f53a123a-592d-4df4-8a84-c22536d07abf?signature=AYABeD73bjcaCOLP%2FO9uGJWMm50AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBEHCVEtmajVEb969bLtizzgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPGRW5caLhflEJb%2BUgIBEIA7L%2B%2FnL8vlrOG1GXqQ5obYgUa8sevuMHaHd2dNRzKgMJe5vKRascoH0JusdB0FiP4RptrW63lbLT8mdcoAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHr8tca8P%2FMEJi446raGhf5AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMG4Ape2bQnDm7uWKVAgEQgDuhJXul3Tynplkv9VNWhnE%2FLDSxvt4e1i4gOaklfD2zmQ9JByuDZ1Y7Bjd0g3Ewgi73%2B%2FCBS9yCmsv9OgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAe6M62CYN3YH8uGXZMar4dIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyn6Zuf8jZm9uhzraECARCAO2H0wreublk%2BIeTgsszukW1iStU3VjyTJrlHj6ftQANcTRi9Qu3DjGrpYYOZzDjVCYhRft%2FE5TzvQ4S4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAEIV9Rm9yfs3gplQY6JKYXb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIlYaDfLm%2F1aaCbzssRrSILzXJGGUB9svb%2BeX4bhuHDugGb2ZJ5Zh9ZSTwKMz%2BTNk74yflrCSukgkACrERju05NYj0%3D&product=jira&product=confluence)** (choose your site, then Jira), then:

1. Open any Jira project, then **Apps → Shipworthy → Demo workspace → Assess 2 releases**. v2.4.0 is **No-Go (91)**, v2.5.0 is **Go (4)**.
2. **Investigate** v2.4.0, open **Blast radius**, then **Remediation plan → Select steps 1–3** (91 → 23).
3. In Rovo Chat pick **Shipworthy** and ask *"Is v2.4.0 in the demo workspace safe to deploy?"*, then *"What if we fix PAY-231 and the CVE?"*
4. Switch to **Live data** in any project with versions to run the same engine on your own Jira.

The full walkthrough, including MCP, is in [docs/JUDGE_SETUP.md](docs/JUDGE_SETUP.md).

**No Atlassian site?** Open the **[browser demo](https://warhawkadi.github.io/shipworthy/#/demo)**: the same UI and scoring engine against the demo workspace, with nothing to install. Live data needs the app in Jira, so the browser demo shows the demo workspace only. To run it locally instead:

```bash
npm install
npm run dev:ui          # http://localhost:5173/#/demo  (add ?module=panel for the issue panel)
```

## Deploy your own

Requirements: Node **22.23.4+** or **24.22.1+** (needed by Forge CLI 16), and a Jira Cloud site where you are an admin. The Rovo agent and MCP need a site with Rovo, for example a Forge demo site (`npx forge site provision`).

```bash
npm ci
npm run preflight                   # checks Node, app registration, UI build and Forge login, and prints the fix for each
npx forge login
npx forge register "Shipworthy"     # writes the real app id into manifest.yml
npm run build && npx forge deploy   # development environment
npx forge install --site <your-site>.atlassian.net --product jira
npx forge install --site <your-site>.atlassian.net --product confluence   # optional: runbook checks
```

For a shareable installation, run `npm run deploy:production` (preflight, build, production deploy) and create a **Sharing** link in the Developer console (app → Distribution). Deploy production before **5 Jan 2027**, when `app.rovo` metadata becomes mandatory for apps with Rovo skills or MCP and the current CLI cannot add it yet.

Policy settings, MCP tool exposure, the optional Teamwork Graph persisted queries and seeding a live sandbox project are covered in [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md).

## Engineering quality

`npm run verify` runs every check below. CI runs it on every push to `main` and on every pull request ([workflow](.github/workflows/ci.yml)).

| Check | Coverage |
|---|---|
| **277 automated tests** (Vitest) | Scoring scenarios, projections and caps, brute-force cross-checks of the Shapley, interval, graph and recourse maths, SHA-256 and RFC 9162 Merkle proofs re-verified with `node:crypto`, Jira, Teamwork Graph and Confluence adapters (pagination, 429 back-off, errors inside HTTP 200, exhausted time budgets, CQL injection, unsafe URLs), storage concurrency and failure modes, decision races, policy transitions, resolvers and actions, input validation, and the UI rendered in jsdom against the real engine |
| **Accessibility** | axe-core WCAG 2.1 A/AA checks on the dashboard, every release tab, the what-if panel, the issue panel and the scoring explainer |
| **Security scan** | Secrets, egress, `asApp` usage, unsafe HTML and read-only scopes |
| **Atlassian's own tooling, offline** | The manifest is validated with `@forge/manifest`, and the backend is bundled with the Forge CLI's bundler |
| **Types and lint** | Strict TypeScript and ESLint across the backend, the tests and the UI |

Production hardening includes:

* Caches are versioned by policy and evidence configuration, so a score can never be read under different rules.
* Immutable assessment candidates and a recency cursor stop a slower collection from overwriting fresher evidence.
* A per-invocation time budget degrades to partial evidence rather than a failed request.
* Very large assessments are split across storage values by size, and assessing a 300-item release takes about half a second on a laptop.
* Work item titles, names and justifications are escaped in the brief, so third-party text cannot add disguised links, images, HTML or headings.

<details>
<summary><b>Development commands and project layout</b></summary>

```bash
npm test                     # Vitest: backend (node) and UI (jsdom) projects
npm run lint && npm run typecheck
npm run security:scan        # secrets, egress, asApp usage, unsafe HTML
npm run manifest:validate    # validates manifest.yml with @forge/manifest (offline)
npm run forge:bundle-check   # bundles src/ with the Forge CLI's own bundler
node scripts/verify-certificate.mjs bundle.json   # re-verify a "Copy VSA proof" export offline
```

```text
src/core            deterministic engine (pure functions)
src/models          shared data contracts
src/integrations    demo and live context providers (Jira, Teamwork Graph, Confluence)
src/service         the single orchestration layer
src/storage         Forge KVS and in-memory stores
src/security        validation, errors, access control
src/resolvers       Custom UI resolver handlers
src/actions         Rovo and MCP action handlers
static/gatekeeper   React Custom UI (Vite)
rovo/               agent prompt and the release-readiness-audit skill
test/               backend tests; UI tests live next to the UI source
```

The code keeps the project's working name in a few internal identifiers (`GatekeeperService`, `static/gatekeeper`, the `rg-` CSS prefix).

</details>

## Documentation

| | |
|---|---|
| [Judge setup](docs/JUDGE_SETUP.md) | Installation and a full walkthrough of Jira, Rovo and MCP |
| [Demo script](docs/DEMO_SCRIPT.md) | The five-minute video, scene by scene |
| [Admin guide](docs/ADMIN_GUIDE.md) | Scopes, policy settings, MCP exposure, Teamwork Graph queries, sandbox seeding, data handling |
| [Architecture](docs/ARCHITECTURE.md) | Layers, the assessment pipeline and trust boundaries |
| [Technical decisions](docs/TECHNICAL_DECISIONS.md) | Why each rule and trade-off was chosen |
| [Integration status](docs/INTEGRATION_STATUS.md) | What is verified offline and what still needs a live site |
| [Known limitations](docs/KNOWN_LIMITATIONS.md) | Platform and product limits, stated plainly |

## Status and known limitations

* Shipworthy is **deployed to production**: `forge lint` reported no issues, and Atlassian reported the deployed version as **eligible for the Runs on Atlassian program**. Offline, the manifest is validated with Atlassian's validator, the backend is built with the Forge CLI's bundler, and 277 tests pass. Each live integration is tracked in [docs/INTEGRATION_STATUS.md](docs/INTEGRATION_STATUS.md) and is only marked verified once exercised on an installed site.
* No supported API gives a Jira-installed Forge app per-component health, so component health is demonstrated with demo data. Live components report ownership only.
* Teamwork Graph and Rovo MCP are in Preview. Vulnerabilities and builds need persisted queries registered by the app owner.
* `app.rovo` metadata becomes mandatory on 5 Jan 2027, and the current Forge CLI rejects it.

Full list: [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).

## License

[MIT](LICENSE)

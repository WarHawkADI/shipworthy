# Technical decisions

## TD-1 One deterministic engine, many interfaces
**Decision:** All scoring lives in `src/core` as pure functions; the UI resolvers and the Rovo/MCP actions call the same `GatekeeperService`.
**Why:** The brief requires identical answers across Jira, Rovo and MCP and forbids the LLM from computing risk. A test (`test/actions/actions.test.ts`) asserts the UI, Rovo and MCP paths return the same score for the same release.

## TD-2 Transparent, capped, additive scoring
**Decision:** `points = category weight × severity multiplier`, per-category caps, clamp at 100, contributions scaled to sum to the score.

| Category | Weight | Cap |
|---|---|---|
| Open blocking dependencies | 22 | 40 |
| Security vulnerabilities | 28 | 40 |
| Failed deployments & builds | 18 | 30 |
| Unmerged pull requests | 12 | 24 |
| Unhealthy components | 14 | 20 |
| Unfinished release scope | 10 | 15 |
| Missing component ownership | 8 | 10 |
| Missing runbooks | 10 | 15 |
| Stale documentation | 8 | 10 |
| Missing evidence | 6 | 15 |

Severity multipliers: critical 1.0 · high 0.7 · medium 0.4 · low 0.15 · info 0. Risk levels: Low 0–19, Moderate 20–39, Elevated 40–59, High 60–79, Critical 80–100.
**Why:** Easy to explain in one sentence, impossible for one noisy category to dominate, and every number appears in the UI's "Score breakdown".

## TD-3 Gates and readiness order
**Decision:** Gates (critical blocker, critical vulnerability, failed/rolled-back production deployment) force **No-Go** regardless of score. Then *Needs investigation* if required evidence (work items, dependencies) is missing, coverage < 60% or confidence < 60%. Then *Go with conditions* (high-severity finding or score ≥ 20). Otherwise *Go*.
**Why:** A single critical issue must block even if the total looks moderate, and missing data must never look safe.

## TD-4 Missing data is not proof of safety
**Decision:** Coverage states distinguish *empty* (source checked, nothing linked) from *unavailable / not configured / error*. Empty external sources earn only 25% confidence credit; unavailable sources produce evidence-gap findings. Dependencies are the exception (links come with the issues, so "no links" is a verified fact).
**Why:** The most dangerous failure mode of a release gate is silently passing a release because an integration was disconnected.

## TD-5 Counterfactual remediation impact
**Decision:** A recommendation's expected score reduction is computed by re-scoring without the finding.
**Why:** With caps, naive subtraction is wrong (fixing one of two capped blockers removes 18, not 22 points). Tested in `test/core/recommendations.test.ts`.

## TD-5a Path to Go and what-if are engine projections
**Decision:** Each remediation step carries `projectedAfter`, the score and verdict once that step and every earlier step are done. Any set of fixes can be simulated. Both use `projectOutcome` in `src/core/what-if.ts`, which re-scores the remaining findings with the normal scoring and readiness rules. Evidence coverage and confidence stay as they are today.
* The UI what-if runs this same code in the browser, on the assessment the user is looking at. Every assessment response carries the policy the server scored or refreshed it with, and the browser projects with that policy, never the one loaded at startup, so a threshold change cannot split the page between two policies. It is instant, and it can never re-collect evidence or overwrite the stored assessment.
* `simulate_release_fixes` (Rovo/MCP) runs it on the server, on the same assessment that `assess_release_readiness` reports when that is less than 15 minutes old.
* `computePathToGo` reuses the stored per-step projections and computes any later steps on demand, so "steps to Go" is exact even beyond the stored steps. When fixing everything still cannot reach Go, it reports the missing evidence instead of the findings.
**Why:**
* An LLM must never do this arithmetic. Caps make it non-additive: fixing both of two capped blockers removes 40 points, not 18 + 18.
* Keeping coverage fixed means a release with evidence gaps still projects *Needs investigation*. Fixing findings cannot paper over missing data.

## TD-5b Time budget per invocation
**Decision:** Each invocation gets a time budget below the Forge runtime limit: 20 s for UI resolvers (limit 25 s) and 45 s for actions (limit 55 s).
* Teamwork Graph lookups, which are ordered by work item priority, stop starting when less than 3 s remains.
* Retries never sleep past the budget.
* Skipped work is reported as *partial* or *unavailable* coverage with a precise message.

**Why:** A platform-stopped invocation returns nothing. A partial assessment with honest coverage is still useful and lowers confidence on its own.

## TD-5c Versioned, size-aware storage
**Decision:**
* Stored assessments carry `schemaVersion`; records written by older versions are treated as not cached.
* `scopeIssueKeys`, `scopeComponentNames` and `entityCounts` are never trimmed.
* Very large assessments are compacted (evidence lists, lower-ranked finding details) and, if still too big, split across KVS values that are keyed by assessment ID and written before the record that references them.

**Why:**
* Forge KVS caps a value at 240 KiB.
* Views must be able to tell "contributes no risk" from "was not analysed", and "no blockers" from "list was trimmed".

## TD-6 Teamwork Graph via curated + persisted queries
**Decision:** Pull requests and deployments use documented curated fields; vulnerabilities and builds use persisted Cypher queries registered by a contributor and configured with Forge environment variables.
**Why:** Raw Cypher is unavailable to new apps. Curated queries need no setup; persisted ones are explicit and reported as `not_configured` until enabled.

## TD-7 No component health in live mode
**Decision:** Live component health is reported as *unknown*; health scoring is exercised with demo data only.
**Why:** No documented API gives a Jira-installed Forge app per-component health (Teamwork Graph's `CompassComponent` has no score; Compass is being phased out and is not supported for cross-product compatibility). Inventing health would violate "never present fabricated data as live".

## TD-8 User-context access only
**Decision:** Every product read uses `api.asUser()`. Teamwork Graph supports only user context anyway. No `asApp()` fallback for product data (enforced by `npm run security:scan`).
**Why:** Agents and MCP clients must never see more than the invoking user. Live assessments are cached per user for the same reason.

## TD-9 Append-only decision audit
**Decision:** Each decision is a new KVS key written with `FAIL_IF_EXISTS`; sequence numbers are gap-free and robust to concurrent writers and stale listings. Overrides of the engine recommendation are flagged. The stored assessment snapshot is aggregate-only (no entity titles).

## TD-10 Demo data as a separate, labelled data source
**Decision:** A synthetic "Payments Platform" workspace (`mode: 'demo'`) with reversible remediation patches. Every demo evidence item has `source: 'demo'`; the UI, Rovo and MCP outputs say "DEMO DATA".
**Why:** The 5-minute judge demo must be reproducible on any site without depending on connected dev tools, while never mixing synthetic and live data.

## TD-11 Custom UI (React) rather than UI Kit
**Decision:** One Vite/React 19 bundle for the project page and the issue panel, styled with Atlassian design tokens (`view.theme.enable()`), so it follows light and dark themes.
**Why:** The dashboard needs gauges, stacked bars, sparklines and dense tables. A browser preview (`--mode preview`) runs the real engine against the demo workspace for fast iteration and tests.

## TD-12 Toolchain
* TypeScript 6.0 (typescript-eslint does not support 7.x yet); the Forge CLI's bundler (ts-loader) compiles it successfully.
* Node 22 runtime (`nodejs22.x`, arm64). Forge CLI 16 requires Node ≥ 22.23.4.
* Vitest 5 (backend in Node, UI in jsdom), ESLint 10.

## TD-13 Cross-product compatibility for Confluence
**Decision:** `app.compatibility: jira required, confluence optional`.
**Why:** Documented way for a Jira app to call Confluence APIs. Trade-off: multi-app apps can only be listed on Marketplace as paid apps.

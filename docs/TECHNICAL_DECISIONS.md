# Technical decisions

## TD-1 One deterministic engine, many interfaces
**Decision:** All scoring lives in `src/core` as pure functions; the UI resolvers and the Rovo/MCP actions call the same `GatekeeperService`.
**Why:** The brief requires identical answers across Jira, Rovo and MCP and forbids the LLM from computing risk. A test (`test/actions/actions.test.ts`) asserts the UI, Rovo and MCP paths return the same score for the same release.

Cached scores are also policy- and evidence-configuration-bound. A cached assessment is reused only when its `policyVersion` and `evidenceConfigVersion` exactly match the current settings and deployment. Dashboard summaries and trend points from other versions are omitted, preventing a score, verdict and what-if from being assembled under different rules or collection sources.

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

## TD-4a Optional evidence sources are an explicit, versioned waiver
**Decision:** Jira admins can mark sources the team does not connect to Jira (pull requests, builds, deployments, vulnerabilities, components, documentation) as optional. When an optional source is *not configured* or has *nothing linked*, that gap is left out of confidence, an unconfigured one is left out of coverage, and no evidence-gap finding is raised. Everything else is unchanged: findings from the source's real data still score and gate; *error*, *unavailable* (including timeouts) and *partial* are never waived; work items and dependencies can never be optional. The choice is part of the policy, so it changes the policy version and forces re-assessment. Waived sources are labelled *Optional* on the Evidence tab and listed in the brief, and the agent report marks them `notCountedByPolicy`.
**Why:** Without it, a team whose Jira has no CI or security-scanner integration can never get a Go: confidence stays below 60% however clean the release is. Lowering the global confidence bar would hide every gap; a per-source waiver hides only the gaps the team has explicitly said do not apply. Because coverage gives a checked, empty source full credit, removing it would *lower* coverage, so the two metrics waive different states. Confidence is a weighted average, so leaving a source out would lower it in the rare case where the remaining sources are weaker than the waived source's partial credit (for example when they all failed). Confidence is therefore the higher of "waived sources left out" and "every source counted", and "not counted" is reported only when leaving them out is what the score used. The option therefore never lowers coverage or confidence by construction, and a test checks it for every state of each optional source, with the other sources all in each possible state.

## TD-5 Counterfactual remediation impact
**Decision:** A recommendation's expected score reduction is computed by re-scoring without the finding.
**Why:** With caps, naive subtraction is wrong (fixing one of two capped blockers removes 18, not 22 points). Tested in `test/core/recommendations.test.ts`.

## TD-5a Path to Go and what-if are engine projections
**Decision:** Each remediation step carries `projectedAfter`, the score and verdict once that step and every earlier step are done. Any set of fixes can be simulated. Both use `projectOutcome` in `src/core/what-if.ts`, which re-scores the remaining findings with the normal scoring and readiness rules. Evidence coverage and confidence stay as they are today.
* The UI what-if runs this same code in the browser, on the assessment the user is looking at. Every assessment response carries the policy the server actually scored it with, and the browser projects with that policy, never the one loaded at startup. If settings change, the cache is invalidated and evidence is scored again before it is reused. It is instant, and it can never re-collect evidence or overwrite the stored assessment.
* `simulate_release_fixes` (Rovo/MCP) runs it on the server, on the same assessment that `assess_release_readiness` reports when that is less than 15 minutes old.
* `computePathToGo` reuses the stored per-step projections and computes any later steps on demand, so "steps to Go" is exact even beyond the stored steps. When fixing everything still cannot reach Go, it reports the missing evidence instead of the findings.
**Why:**
* An LLM must never do this arithmetic. Caps make it non-additive: fixing both of two capped blockers removes 40 points, not 18 + 18.
* Keeping coverage fixed means a release with evidence gaps still projects *Needs investigation*. Fixing findings cannot paper over missing data.

## TD-5b Time budget per invocation
**Decision:** Each invocation gets a time budget below the Forge runtime limit: 20 s for UI resolvers (limit 25 s) and 45 s for actions (limit 55 s).
* Teamwork Graph lookups, which are ordered by work item priority, stop starting when less than 3 s remains.
* Jira JQL pagination, component lookups and Confluence runbook searches check the same budget before each new request. Pagination can return a partial set; an exhausted optional-source lookup becomes partial or unavailable coverage.
* Retries never sleep past the budget.
* Skipped work is reported as *partial* or *unavailable* coverage with a precise message.

**Why:** A platform-stopped invocation returns nothing. A partial assessment with honest coverage is still useful and lowers confidence on its own.

## TD-5c Versioned, size-aware storage
**Decision:**
* Stored assessments carry `schemaVersion`; records written by older versions are treated as not cached.
* `scopeIssueKeys`, `scopeComponentNames` and `entityCounts` are never trimmed.
* Very large assessments are compacted (evidence lists, lower-ranked finding details) and, if still too big, split across KVS values that are keyed by a unique write record and written before the record that references them.
* Assessment heads are immutable candidates. A recency cursor selects the current record, especially for same-time updates, while reads choose the newest `evidenceCollectedAt` value so a slower older collection cannot overwrite fresher evidence. Pruning re-reads authority and never removes a different same-time assessment.
* A part or head failure cleans up only that new write. A cursor failure rolls back the provisional head; once publication succeeds, a failed summary/history index update is logged but cannot make the dashboard use the stale index because summaries fall back to the committed cursor/head.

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

Jira and agent callers can bind a decision to the assessment just reviewed by sending its ID. The service compares that ID immediately before appending. A mismatch returns `CONFLICT`, not an audit entry; the UI reloads the changed evidence and requires a second confirmation. Invocation identity and the Teamwork Graph cloud ID come only from trusted Forge context, never action payload data.

## TD-10 Demo data as a separate, labelled data source
**Decision:** A synthetic "Payments Platform" workspace (`mode: 'demo'`) with reversible remediation patches. Every demo evidence item has `source: 'demo'`; the UI, Rovo and MCP outputs say "DEMO DATA".
**Why:** The 5-minute judge demo must be reproducible on any site without depending on connected dev tools, while never mixing synthetic and live data.

## TD-11 Custom UI (React) rather than UI Kit
**Decision:** One Vite/React 19 bundle for the project page and the issue panel, styled with Atlassian design tokens (`view.theme.enable()`), so it follows light and dark themes. Route changes and issue navigation hide stale results immediately, and the blast-radius SVG has a semantic entity/relationship view for non-visual interaction.
**Why:** The dashboard needs gauges, stacked bars, sparklines and dense tables. A browser preview (`--mode preview`) runs the real engine against the demo workspace for fast iteration and tests.

## TD-12 Toolchain
* TypeScript 6.0 (typescript-eslint does not support 7.x yet); the Forge CLI's bundler (ts-loader) compiles it successfully.
* Node 22 runtime (`nodejs22.x`, arm64). Forge CLI 16 refuses to start on Node older than 22.23.4 (or 24.22.1); `npm run preflight` checks this and the other deploy prerequisites.
* Vitest 5 (backend in Node, UI in jsdom), ESLint 10.

## TD-14 Five formal research layers on top of the deterministic core
**Decision:** Keep the existing 0–100 capped-additive score and readiness rules intact (so scores stay transparent and backwards-compatible), and attach five verified formal analyses to every `ReleaseAssessment`:
1. **Evidential bounds (`src/core/evidential.ts`)**: one-sided `[R_min, R_max]` interval + Subjective Logic `(b, d, u)`. Avoids Dempster's normalization rule, which can erode a confirmed blocker when unrelated checks pass.
2. **Exact Owen-Shapley attribution (`src/core/shapley.ts`)**: multiplicity-compressed `BigInt` DP with categories as a priori unions (categories as accountable units, exact quotient property), plus exact/seeded work-item Shapley. Canonical finding deduplication precedes attribution to prevent split-manipulation.
3. **Multi-hop graph intelligence (`src/core/graph.ts`)**: Tarjan SCC cycle detection (emits a gating `circular_dependency` finding), up to 3-hop Jira dependency traversal, leaky Noisy-OR `[L, U]` cascade bounds (labelled as ordinal policy priors), structural chokepoints, Hassan change dispersion, Avelino release bus factor, and diagnostic-only cross-team flags (per Mauerer et al. TSE 2022).
4. **Exact Pareto recourse & Picard descoping (`src/core/recourse.ts`)**: monotone DP with CXp irredundancy checks, ICLR 2024 preclusion certificates when evidence gaps block Go, and Picard-closed Fix-vs-Descope trade-offs that preserve component-wide CVEs whenever remaining work still touches that component.
5. **RFC 9162 Merkle transparency & SLSA VSA (`src/core/transparency.ts`)**: RFC 8785 JCS + portable FIPS 180-4 SHA-256 certificates, hash-chained Merkle decision logs, C2SP checkpoints, `expectedCertificateDigest` binding on `record_release_decision`, and pull-based verification via `verify_audit_trail` + `scripts/verify-certificate.mjs` (zero egress).

## TD-13 Cross-product compatibility for Confluence
**Decision:** `app.compatibility: jira required, confluence optional`.
**Why:** Documented way for a Jira app to call Confluence APIs. Trade-off: multi-app apps can only be listed on Marketplace as paid apps.

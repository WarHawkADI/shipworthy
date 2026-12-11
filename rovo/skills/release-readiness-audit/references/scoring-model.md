# Scoring model (deterministic)

Shipworthy calculates every number below in code. The same engine and policy are used by the Jira UI, the Rovo agent and the MCP tools, so they always agree.

## Risk score (0-100)

1. Each finding earns `points = category weight × severity multiplier`.
2. Each category's points are capped.
3. The capped categories are summed and clamped to 100.
4. A finding's **contribution** is its share of the final score after caps, so contributions add up to the score.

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

Severity multipliers: critical 1.0, high 0.7, medium 0.4, low 0.15, info 0.

Risk levels: Low 0-19, Moderate 20-39, Elevated 40-59, High 60-79, Critical 80-100.

## Gates (force No-Go)

- A critical blocking dependency (an unresolved issue that *blocks* release work).
- A critical, open vulnerability.
- A failed or rolled-back production deployment.

## Verdicts (evaluated in order)

1. **No-Go**: any gate, or score ≥ 60 (default No-Go threshold).
2. **Needs investigation**: required evidence (work items, dependencies) unavailable, evidence coverage < 60%, or confidence < 60%.
3. **Go with conditions**: any high-severity finding, or score ≥ 20.
4. **Go**: otherwise.

Admins can change the thresholds; the report includes the `policyVersion` used.

## Confidence and coverage

- **Evidence coverage**: weighted share of evidence sources that could be checked (work items 20, dependencies 15, pull requests 15, vulnerabilities 15, deployments 12, components 10, documentation 8, builds 5).
- **Confidence** = evidence strength × freshness. Sources that returned *nothing linked* get reduced credit, because absence of data is not proof of safety. Evidence older than 1 hour, 1 day and 7 days is discounted to 90%, 75% and 50%.

## Missing data

| Evidence state | Meaning |
|---|---|
| complete | Data was collected and linked items were found. |
| empty | The source was checked and nothing is linked; risk is unverified. |
| partial | Some lookups failed or results were capped. |
| not_configured | The integration is not set up on this site (for example Confluence not connected). |
| unavailable / error | The source could not be reached. |

### Optional sources (admin policy)

Admins can mark sources the team does not connect to Jira (pull requests, builds, deployments, vulnerabilities, components, documentation) as **optional**. Work items and dependencies can never be optional.

- When an optional source is `not_configured` or `empty`, the gap does not lower coverage or confidence and raises no finding. The report marks it with `optional: true` and `notCountedByPolicy: true`.
- Anything an optional source does report is still scored and can still force No-Go.
- `error`, `unavailable` and `partial` are never waived, even for optional sources.
- The area is still **unverified**. Say so, and say that the team's policy does not require it.

## Projections (path to Go and what-if)

- `remediationPlan[].projectedAfter` is the engine's result once that step **and every earlier step** are done. It is re-scored from scratch, so caps are respected: fixing both of two capped blockers can remove more than the two individual reductions added together.
- `pathToGo.stepsToGoWithConditions` and `pathToGo.stepsToGo` count plan steps in order. They are `null` when the plan alone does not reach that verdict, for example because of evidence gaps.
- `simulate_release_fixes` re-scores any set of fixes the same way.
- `optimize_release_plan` computes exact Pareto-optimal `(steps, effort)` recourse plans verified for CXp minimality (or formal preclusion reasons when evidence gaps block Go) plus Picard dependency-closed Fix-vs-Descope trade-offs.
- Projections keep today's evidence coverage and confidence. A release with missing evidence still projects **Needs investigation**. A projection is never the current verdict: say "would be".

## Formal extensions

- **Sound evidential interval `[R_min, R_max]` & Subjective Logic `(b, d, u)`**: `R_min` is verified risk floor; `R_max` adds unobserved/partial/stale category-cap headroom (one-sided: passing checks never dilute verified blockers).
- **Exact Owen-Shapley attribution**: BigInt DP with categories as coalitions satisfies exact efficiency, symmetry and quotient axioms under caps and clamping.
- **Multi-hop graph intelligence**: Tarjan SCC circular-blocking detection, leaky Noisy-OR `[L, U]` cascade bounds via max-product Dijkstra, structural chokepoints, component dispersion entropy, Avelino bus factor and diagnostic cross-team flags.
- **Cryptographic audit transparency**: RFC 8785 JCS + SHA-256 in-toto/SLSA VSA certificates and hash-chained RFC 9162 Merkle decision logs verifiable offline via `verify_audit_trail`.

# Tools

All tools run as the current user, so results respect that user's Jira, Confluence and Teamwork Graph permissions. Pass `dataSource: "demo"` only for the synthetic demo workspace.

| Tool | Use it for | Required inputs | Optional inputs |
|---|---|---|---|
| `list_releases` | Find releases, latest scores and decisions | — | `projectKey`, `dataSource`, `includeReleased` |
| `get_release_readiness_report` | Verdict, findings, breakdown, remediation, trend, decisions (reuses ≤15-minute-old evidence) | `release` | `projectKey`, `dataSource` |
| `analyze_release_blast_radius` | Fresh evidence collection; impacted components, blocking chains, issue ranking | `release` | `projectKey`, `dataSource` |
| `check_runbook_freshness` | Runbook coverage and staleness per component | `release` | `projectKey`, `component`, `dataSource` |
| `get_issue_release_risk` | One work item's risk contribution and context | `issueKey` (or current work item) | `dataSource` |
| `simulate_release_fixes` | Deterministic what-if: projected score and verdict if the listed fixes were done (records nothing) | `release`, `fixes` (comma-separated finding ids, work item keys, CVE ids or component names) | `projectKey`, `dataSource` |
| `optimize_release_plan` | Exact Pareto actionable recourse (minimum effort/steps, CXp minimal) and Picard-closed Fix-vs-Descope trade-offs | `release` | `projectKey`, `dataSource` |
| `verify_audit_trail` | Verify the RFC 9162 Merkle decision log and return C2SP checkpoint, proofs and SLSA VSA certificate | `release` | `projectKey`, `dataSource` |
| `record_release_decision` | Append a Go/No-Go decision to the hash-chained Merkle audit trail | `release`, `decision` (`GO`/`NO_GO`), `justification` (≥10 chars) | `projectKey`, `dataSource`, `expectedAssessmentId`, `expectedCertificateDigest` |

`release` accepts a version name (`v2.4.0` or `2.4.0`) or a numeric Jira version id.

Every successful result includes `ok: true`. Errors return `ok: false` with `error.message` and `error.hint`.

Fields to read carefully:

* `check_runbook_freshness` → `status`. Only `PASS` means the runbooks are fine.
  * `ISSUES_FOUND`: missing or stale runbooks.
  * `UNVERIFIED`: documentation could not be read, so runbook freshness is unknown.
  * `COMPONENT_NOT_IN_RELEASE`: the requested component is not part of the release. Suggest a name from `componentsInScope`.
* `get_release_readiness_report` → `pathToGo` and `remediationPlan[].projectedAfter`. These give the projected score and verdict after doing the plan steps in order, re-scored by the engine. `blockers[].id`, `topRisks[].id` and `remediationPlan[].fixes` are the finding ids that `simulate_release_fixes` accepts.
* `get_release_readiness_report` → `shareableBrief`. A Markdown brief built by the engine (verdict, blockers, path to Go, next steps, latest decision). It has the same format as **Copy brief** in Jira and describes the assessment this action used. Relay it verbatim when the user wants something to share.
* `simulate_release_fixes` → `current` and `projected`. A projection assumes today's evidence coverage. Report it as "would be", never as the new verdict, and list `unmatched` references.
* `get_issue_release_risk` → `analysedInAssessment`. When it is `false`, the work item was not part of the evidence, for example because the release has more work items than the analysis limit. Its points are `null`. Report its risk as unknown and relay `note`. Never say it carries no risk.

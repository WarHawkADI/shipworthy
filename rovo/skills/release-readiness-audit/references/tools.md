# Tools

All tools run as the current user, so results respect that user's Jira, Confluence and Teamwork Graph permissions. Pass `dataSource: "demo"` only for the synthetic demo workspace.

| Tool | Use it for | Required inputs | Optional inputs |
|---|---|---|---|
| `list_releases` | Find releases, latest scores and decisions | — | `projectKey`, `dataSource`, `includeReleased` |
| `get_release_readiness_report` | Verdict, findings, breakdown, remediation, trend, decisions (reuses ≤15-minute-old evidence) | `release` | `projectKey`, `dataSource` |
| `analyze_release_blast_radius` | Fresh evidence collection; impacted components, blocking chains, issue ranking | `release` | `projectKey`, `dataSource` |
| `check_runbook_freshness` | Runbook coverage and staleness per component | `release` | `projectKey`, `component`, `dataSource` |
| `get_issue_release_risk` | One work item's risk contribution and context | `issueKey` (or current work item) | `dataSource` |
| `record_release_decision` | Append a Go/No-Go decision to the audit trail | `release`, `decision` (`GO`/`NO_GO`), `justification` (≥10 chars) | `projectKey`, `dataSource` |

`release` accepts a version name (`v2.4.0` or `2.4.0`) or a numeric Jira version id.

Every successful result includes `ok: true`. Errors return `ok: false` with `error.message` and `error.hint`.

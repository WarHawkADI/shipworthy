# Known limitations

## Live verification
The app is deployed to production (4 Dec 2026). `forge lint` reported no issues, and Atlassian reported the deployed version as eligible for the Runs on Atlassian program. Offline, the manifest is validated with Atlassian's validator, the backend is built with the Forge CLI's bundler, and 277 automated tests pass. No live integration is claimed as working until it is exercised on an installed site; INTEGRATION_STATUS.md tracks each one.

## Platform limitations
* **`app.rovo` metadata** is documented as required from **5 Jan 2027** for apps with `rovo:skill`/`rovo:mcp`. The current Forge CLI schema (`@forge/manifest` 13.9.1 and 13.10.0-next.3) rejects it. Add the following once the CLI accepts it, otherwise deployments after 5 Jan 2027 will be blocked:
  ```yaml
  app:
    rovo:
      tag: relgate
      description: Deterministic release readiness and blast-radius risk for Jira releases
      keywords: [release-readiness, risk, go-no-go]
  ```
* **Component health in live mode is unknown.** No documented API gives a Jira-installed Forge app per-component health. Teamwork Graph's `CompassComponent` has no score, and Compass is being phased out and is not supported for cross-product compatibility. Health scoring is demonstrated with demo data; live components report ownership only and their coverage is *partial*.
* **Teamwork Graph is in Preview.** Curated queries return at most 25 rows per page. Development signals are queried for up to 30 work items per release (open items first; configurable via `TWG_MAX_ISSUES`), and coverage is marked *partial* when more exist.
* **Vulnerabilities and builds** require persisted queries registered by an app contributor (no curated field exists). Until configured they show *Not configured*.
* **Missing graph scopes return empty results, not errors.** If an admin disables a graph scope, those signals appear as *Nothing linked*. The app treats that as unverified, but cannot distinguish it from "nothing connected".
* **Third-party MCP clients and `asUser()`**: Atlassian documents that remote calls can fail without a consent entry. Live tools then return `CONSENT_REQUIRED`; the app never falls back to app-level access.
* **MCP exposure for apps connected to Jira and Confluence**: Atlassian has acknowledged an issue where enabling the tools while the app is also connected to Confluence shows *Enabled* but the endpoint still refuses them ([report](https://community.developer.atlassian.com/t/rovo-mcp-external-endpoint-returns-not-allowed-to-expose-its-tools-when-enable-tools-is-turned-on-while-the-app-is-connected-to-jira-confluence/103670)). The reported workaround is to enable the tools while the app is connected to Jira only, then reconnect Confluence. MCP has not yet been exercised on the demo site.
* **Confluence** runbook discovery requires connecting the optional Confluence app. Runbooks are matched to components by name in the title or excerpt, which is a heuristic.
* **Multiple-app compatibility** means a Marketplace listing must be paid (Atlassian rule).
* **Rovo confirmation for decisions**: `record_release_decision` is a CREATE action and the agent prompt requires explicit user confirmation, but whether Rovo shows a platform confirmation card is not documented per action verb.

## Product limitations
* Dependency analysis follows "is blocked by" and "depends on" issue links up to 3 hops deep in live Jira (bounded by `MAX_BLOCKER_LOOKUP = 50` per hop and the request time budget) and detects circular blocking deadlocks via Tarjan SCC. Deep chains beyond 3 hops are not traversed.
* Work-item attribution is computed both via proportional equal-split (in `IssueRiskView`) and exact cooperative game-theoretic Shapley values (`attribution.issueAttribution`, exact up to 14 risky items; deterministic seeded antithetic permutation sampling beyond 14).
* Cascade bounds `[L, U]` in the graph intelligence panel use fixed ordinal policy priors rather than empirical incident frequencies; they are explicitly labelled as ordinal priors.
* Because Runs on Atlassian forbids outbound network egress, RFC 9162 Merkle checkpoints cannot be pushed to an external transparency log from inside the app; external CI/auditor pull-witnessing via `verify_audit_trail` and `scripts/verify-certificate.mjs` closes the storage-operator trust gap.
* Path-to-Go and what-if projections assume today's evidence coverage. They re-score findings exactly, but cannot predict new findings that a real fix might reveal. Re-assess after real changes.
* What-if references match finding ids, plan step ids, or the key of the entity a finding is about. "PAY-201" therefore selects nothing when PAY-201 is only *blocked*; resolve the blocker (PAY-231) instead.
* Under heavy rate limiting, a request can run out of its time budget (20 s in Jira, 45 s for agents). Development signals for the lowest-priority work items are then reported as partial rather than checked.
* `npm audit --omit=dev` reports moderate advisories in `glob`/`minimatch` pulled in by Atlassian's `@forge/manifest`. They are not included in either shipped bundle (checked), and fixing them needs major upgrades inside Atlassian's packages. `prosemirror-view` is overridden to the patched 1.x line.
* The readiness brief is Markdown. The Confluence and Jira editors convert it on paste, and pull requests render it; Slack and email show the raw Markdown. The Jira page and `get_release_readiness_report` can describe different assessments when the assessment shown on the page is more than 15 minutes old, because the action then collects fresh evidence first.
* Only unreleased (optionally released) versions of the current project are listed; cross-project releases are not aggregated.
* Live assessments are cached per user, so two users may see different evidence (by design: permission-filtered data is never shared).
* Releases are analysed up to `MAX_RELEASE_ISSUES` work items (default 300). Beyond that, the issue coverage is *partial*, and the issue panel says that a work item outside the analysed set has unknown risk.
* Very large assessments are stored in a shortened form: shorter evidence lists, shorter details for lower-ranked findings, and the top 20 remediation steps. They may also be split across several storage values. Scores, findings and contributions are never dropped. A release that would need more than 12 extra values (roughly several thousand findings) is rejected with a "split the release" message.

## Development environment notes
* The Forge CLI 16 refuses to start on Node older than 22.23.4 (or 24.22.1). Tests and builds run on any Node 22, but deploying needs a newer one. `npm run preflight` checks this, the app registration, the UI build and the Forge login, and prints the fix for each.
* All `npm run` scripts work on Windows, macOS and Linux. Helper scripts read credentials from a git-ignored `.env` file, so no shell-specific syntax is needed.
* TypeScript is pinned to 6.0.x because typescript-eslint does not support TypeScript 7 yet.

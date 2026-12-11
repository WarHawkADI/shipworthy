# TODO

## Done
- [x] Research: Forge modules (schema-verified), Teamwork Graph query API, Rovo agent/skill/actions, Rovo MCP, Codegeist 2026 rules
- [x] Deterministic engine: weights, multipliers, caps, gates, de-duplication, confidence, coverage, freshness, readiness, recommendations, deltas
- [x] Live adapters: Jira REST, Teamwork Graph (curated + persisted), Confluence CQL, retries and partial results
- [x] Demo workspace: v2.4.0 (No-Go) and v2.5.0 (Go), reversible remediation, reset
- [x] Forge KVS storage: per-user cache, append-only decision audit, settings
- [x] Custom UI: dashboard, release detail (6 tabs), issue panel, how-it-works, settings, empty/loading/error states
- [x] Rovo agent, `release-readiness-audit` skill, 7 actions, `rovo:mcp`
- [x] 277 tests (unit, brute-force math checks, integration, security, UI, axe-core); lint; typecheck; offline manifest validation; Forge bundle check; security scan
- [x] Deterministic analytics: multi-hop dependency traversal with cycle detection, leaky Noisy-OR cascade bounds and chokepoints, dispersion and bus factor, sound evidential score intervals, exact Owen-Shapley attribution, exact Pareto recourse with Fix-vs-Descope trade-offs, and RFC 8785 JCS + in-toto/SLSA VSA certificates over an RFC 9162 Merkle audit log with an offline verifier (`scripts/verify-certificate.mjs`); `optimize_release_plan` and `verify_audit_trail` Rovo/MCP tools
- [x] Documentation, demo script, Devpost draft
- [x] Optional live sandbox seeding script (`npm run seed:sandbox`, dry run by default)
- [x] Path to Go (projected verdict per plan step) and what-if simulation in the UI, Rovo and MCP (`simulate_release_fixes`)
- [x] Interactive blast-radius map
- [x] One-click readiness brief (Markdown for Confluence pages, Jira comments and pull requests)
- [x] Per-request time budget, versioned and split storage, issue views robust to trimmed evidence
- [x] Accessibility checks (axe-core) and CI workflow
- [x] Optional evidence sources (admin policy), so live releases on sites without connected dev tools can reach Go
- [x] Cross-platform tooling: lockfile in sync for `npm ci`, Windows-safe bundle check and security scan, `.env` support for helper scripts, `npm run preflight` and `npm run deploy:production`

## Needs owner credentials / tenant
- [ ] Upgrade Node to ≥ 22.23.4 or ≥ 24.22.1 (Forge CLI 16 refuses Node 22.15), then `npm ci` and `npm run preflight`
- [ ] `forge login` and `forge register` (real app ID in `manifest.yml`)
- [ ] `forge lint`, then `forge deploy` and `forge install` on a Rovo-enabled demo site (`forge site provision`)
- [ ] `forge eligibility` to confirm Runs on Atlassian eligibility (designed for it: no egress, no remotes, Forge storage only)
- [ ] Live verification: Jira dashboard, issue panel, Teamwork Graph signals, Confluence runbooks
- [ ] Live verification: Rovo agent conversation and skill
- [ ] Live verification: MCP tools via Claude Code (enable tools in Atlassian Administration)
- [ ] Register TWG persisted queries and set `TWG_QUERY_KEY_*` variables
- [ ] Run `npm run seed:sandbox -- --apply` against a sandbox project and verify the live No-Go result (script written, not yet run live)
- [ ] Production deploy and Sharing installation link, before 5 Jan 2027 (`app.rovo` deadline)
- [ ] Record the 5-minute video, submit on Devpost before 22 Dec 2026 12:00 PT

## Before 5 Jan 2027
- [ ] Add `app.rovo` metadata once the Forge CLI schema accepts it (see KNOWN_LIMITATIONS.md)

## Nice to have
- [x] Transitive dependency chains (up to 3 hops in live Jira + Tarjan SCC cycle detection)
- [ ] Marketplace listing (paid listing required for multi-app compatibility)

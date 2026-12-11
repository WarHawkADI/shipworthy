# Integration status

Legend: ✅ yes · ⚠️ partial / with caveat · ❌ no · ⏳ pending tenant access

"Tested" means automated tests against recorded, documentation-derived response shapes. "Live-verified" means exercised against a real Atlassian site. **The app is deployed to production** (4 Dec 2026): Atlassian's deploy validated the manifest, `forge lint` reported no issues, and the platform reported the deployed version as eligible for the Runs on Atlassian program. It is installed on a Forge demo site with Rovo, connected to Jira (required) and Confluence. Rows still marked ⏳ are exercised on that site next. Nothing in the app presents simulated data as live: demo data is a separate, clearly labelled data source.

| Integration | Verified in docs | Implemented | Tested (automated) | Live-verified | Requires tenant configuration | Fallback |
|---|---|---|---|---|---|---|
| Forge manifest (all modules) | ✅ | ✅ | ✅ Offline validation with `@forge/manifest` (the CLI's validator) | ✅ Deployed to production; `forge lint` clean | — | — |
| Forge bundling (TypeScript backend) | ✅ | ✅ | ✅ Built with the Forge CLI's own webpack/ts-loader bundler (`npm run forge:bundle-check`) | ✅ Packaged and deployed by the Forge CLI | — | — |
| Jira project page (Custom UI) | ✅ | ✅ | ✅ jsdom UI tests + browser preview | ⏳ | — | — |
| Jira issue panel (Custom UI) | ✅ | ✅ | ✅ jsdom UI test + browser preview | ⏳ | — | — |
| Jira REST: versions, JQL search, issue links, components, permissions | ✅ (OpenAPI spec) | ✅ | ✅ Contract tests incl. pagination, 403/404/429/500 | ⏳ | — | Partial evidence is reported, never hidden |
| Teamwork Graph: pull requests (curated query) | ✅ | ✅ | ✅ Pagination, partial errors, errors-in-200, 429 | ⏳ | Site must have TWG; admin consents to graph scopes at install | Coverage `not_configured`/`error` lowers confidence |
| Teamwork Graph: deployments (curated query) | ✅ | ✅ | ✅ | ⏳ | As above | As above |
| Teamwork Graph: vulnerabilities (persisted Cypher) | ✅ | ✅ | ✅ | ⏳ | Register query (`npm run twg:register` or TWG Labs) and set `TWG_QUERY_KEY_VULNERABILITIES` | Shown as `not_configured` until set |
| Teamwork Graph: builds (persisted Cypher) | ✅ | ✅ | ✅ | ⏳ | Register query and set `TWG_QUERY_KEY_BUILDS` | Shown as `not_configured` until set |
| Confluence runbook discovery (CQL by label) | ✅ | ✅ | ✅ Incl. CQL-injection guard and not-connected handling | ⏳ | Connect the app to Confluence (optional compatibility) and label runbooks | `not_configured` |
| Component ownership (Jira components / Compass-backed) | ✅ | ✅ | ✅ | ⏳ | Components on work items | Owner marked *unknown* (no false "unowned" finding) |
| Component **health** (Compass scorecards) | ❌ No documented source for a Jira-installed Forge app; Compass is being phased out | ⚠️ Demo data only | ✅ (demo) | ❌ **Blocked** | — | Live health reported as *unknown*; components coverage is *partial* |
| Rovo agent `Shipworthy` | ✅ | ✅ | ✅ Action handlers tested; manifest validated | ⏳ | Rovo-enabled site (demo site or judge site) | — |
| Rovo skill `release-readiness-audit` (Preview) | ✅ | ✅ | ✅ Manifest + SKILL.md validated | ⏳ | Rovo-enabled site | — |
| Rovo actions (9, shared deterministic engine, including the what-if simulator, plan optimiser and audit-log verifier) | ✅ | ✅ | ✅ Incl. cross-interface score consistency and LLM-input validation | ⏳ | — | — |
| Atlassian MCP (`rovo:mcp`, 9 tools) (Preview) | ✅ | ✅ | ✅ Same handlers as Rovo | ⏳ Tools not yet enabled on the demo site (see the Atlassian issue in KNOWN_LIMITATIONS.md) | Admin enables tools per installation; user completes OAuth 2.1 | Demo mode works without product API consent |
| `app.rovo` metadata | ✅ (docs) | ❌ | — | — | — | **Blocked by CLI schema**; add when supported (before 5 Jan 2027) |
| Forge KVS storage | ✅ | ✅ | ✅ Logic tested with the in-memory store (same interface) | ⏳ | — | — |
| Go/No-Go audit trail (append-only) | — | ✅ | ✅ Incl. concurrent-writer conflict | ⏳ | — | — |
| Sandbox seeding script (`npm run seed:sandbox`, optional) | ✅ (OpenAPI spec) | ✅ | ⚠️ Lint and missing-credentials guard only; dry run by default | ⏳ | Jira project you administer, API token | Verifies "Blocks" link direction after creating it and recreates it if reversed |

## Known external-client caveat (MCP)

Atlassian documents that for third-party MCP clients, `asUser()` calls can fail unless the user has a consent entry for the app (the user opens the app once in Jira and allows access). Shipworthy never silently falls back to `asApp()` for product data. In that situation live tools return `CONSENT_REQUIRED` with a hint, while demo-workspace tools keep working because they do not call product APIs.

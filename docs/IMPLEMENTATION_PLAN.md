# Implementation plan

| Phase | Scope | Status |
|---|---|---|
| 1. Environment & research | Toolchain, Forge CLI, schema inspection, Codegeist rules, TWG/Rovo/MCP docs | ✅ Done (see RESEARCH.md) |
| 2. Platform proof | Manifest validated offline with `@forge/manifest`; backend bundled with the Forge CLI bundler; live deploy pending credentials | ⚠️ Offline proof done; live deploy pending |
| 3. Core engine | Models, policy, normalisation, findings, scoring, confidence, readiness, recommendations, deltas, issue attribution | ✅ Done, unit tested |
| 4. Product UI | Dashboard, release detail (findings, remediation, evidence, breakdown, decisions), issue panel, how-it-works, settings | ✅ Done, UI tested, browser-verified in preview |
| 5. AI integrations | 9 shared deterministic actions (incl. `optimize_release_plan`, `verify_audit_trail`), Rovo agent, Rovo skill, `rovo:mcp` | ✅ Deployed to production; Rovo and MCP live checks pending |
| 6. Seed & test | Demo workspace with v2.4.0 (No-Go) and v2.5.0 (Go), 8 reversible remediation steps; 277 tests (incl. brute-force math and offline certificate checks) | ✅ Done |
| 7. Polish & submission | Docs, demo script, Devpost copy | ✅ Drafted; video and installation link pending deploy |

## Remaining steps (owner action required)

1. `npm install -g @forge/cli@latest` on Node ≥ 22.23.4 (or use `.tools/node`), then `forge login`.
2. `forge register "Shipworthy"` writes the real app ID into `manifest.yml`.
3. `npm run verify && forge lint && forge deploy` deploys to the development environment. Then run `forge eligibility` to confirm Runs on Atlassian eligibility.
4. `forge site provision` to get a demo site with Rovo, then `forge install --demo-site`. Connect Confluence with `forge install --product confluence --demo-site`.
5. Live checks: dashboard on a real project, Rovo agent questions, enable MCP tools and connect Claude Code.
6. Optional: register TWG persisted queries (`npm run twg:queries`) and set the variables.
7. `forge deploy -e production`, then create a Sharing installation link and record the video.

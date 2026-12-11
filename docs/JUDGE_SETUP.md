# Judge setup guide

Shipworthy works on any Jira Cloud site. **The reproducible Jira demo needs no tenant data setup beyond installing the app**: it includes a synthetic, clearly labelled demo workspace (project `PAY`, releases v2.4.0 and v2.5.0). Rovo and MCP are part of the full walkthrough and need the site requirements below. Live data works on any project with versions.

**No time to install?** The [browser demo](https://warhawkadi.github.io/shipworthy/#/demo) runs the same UI and scoring engine against the demo workspace, so steps 2.3 to 2.6 below work there too. Rovo, MCP and live data need the installed app.

## Requirements

| Feature | Requirement |
|---|---|
| Jira dashboard, release detail, issue panel, decisions, demo workspace | Jira Cloud. Installing user must be a site admin |
| Rovo agent and skill | Site with **Rovo** activated (judges' sites have Rovo; free *Cloud developer* sites do not) |
| MCP tools from Claude Code / Cursor | Rovo activated, plus an admin enabling the app's MCP tools (step 3) |
| Live pull requests / deployments | Teamwork Graph available and dev tools connected to Jira |
| Live runbook checks | App connected to Confluence (optional) and pages labelled `runbook` |

## 1. Install

1. Open the installation link from the Devpost submission.
2. Choose your site and **Jira**, review the scopes (all read-only) and confirm. Installing apps with Teamwork Graph scopes requires an organization admin.
3. Optional, for runbook checks: open the same link again and choose **Confluence** to connect the optional Confluence app.

## 2. Try the Jira experience (2 minutes)

1. Open any Jira project, then **Apps → Shipworthy** in the project sidebar.
2. Switch the **Data source** toggle to **Demo workspace**.
3. Click **Assess 2 releases**. v2.4.0 is **No-Go (91, Critical)**, v2.5.0 is **Go (4, Low)**.
4. Click **Investigate** on v2.4.0. Then:
   * **Findings**: three blockers, each explaining what was found, why it matters, what is affected and what to do next.
   * **Blast radius**: the release at the centre, impacted components by health, work items sized by risk, and the two blockers (PAY-231, PLAT-88) reaching in from outside the release. Select `PAY-201` to open its risk view.
   * **Accessible map**: expand **Explore this blast radius as a text list** to inspect the same components, work items and blocker relationships without reading the SVG.
   * **Remediation plan**: the *Path to Go* projects steps 1–3 to *Go with conditions* (risk 23) and steps 1–5 to *Go*. Click **Select steps 1–3** to see the live what-if: risk 91 → 23, No-Go → Go with conditions. The prominent caveat states that this is a projection using today's evidence, not a new assessment. Below it, **Optimal recourse & Fix-vs-Descope** shows the cheapest plans (3 fixes, effort 19, for Go with conditions) and that descoping PAY-201 and PAY-202 leaves one fix, the CVE patch, to ship 10 of 12 work items.
   * **Simulate: resolve PAY-231** applies a demo fix and re-assesses: risk 91 → 75, with a finding-by-finding explanation.
   * **Score breakdown** shows every weight, cap and multiplier.
   * **Decisions**: record a Go/No-Go with a justification and see the audit trail. A Go against a No-Go must be acknowledged as an override. If another assessment appears while the form is open, the server rejects the stale decision and asks for a second review. After recording, the RFC 9162 Merkle log shows as verified. **Copy VSA proof** exports a bundle; save it as `bundle.json` and run `node scripts/verify-certificate.mjs bundle.json` from the repository to re-check it with Node's own crypto.
5. Click any work item chip, such as `PAY-201`, to see the issue-level risk view. The same view appears as the **Release risk** issue panel on real issues.
6. Use **Reset demo** (top banner) to start over.

For live data, switch back to **Live data** in a project that has unreleased versions. On a site without development tools connected to Jira, a release whose work is all done shows **Needs investigation** rather than Go: nothing is linked for pull requests or deployments, and missing evidence never counts as safe. As a Jira admin, open **How scoring works → Policy settings → Optional evidence sources**, tick the sources your site does not use, save, and re-assess. The release is then Go, and the Evidence tab labels those sources *Optional*. Blockers, unfinished work and anything a source does report still count.

## 3. Rovo agent (1 minute)

1. Open **Rovo Chat** and choose the **Shipworthy** agent.
2. Try:
   * "Is v2.4.0 in the demo workspace safe to deploy?"
   * "What should the team fix first?"
   * "What is the fastest way to ship v2.4.0?" (calls `optimize_release_plan`)
   * "Can we trust the decision history for v2.4.0?" (calls `verify_audit_trail`)
   * "What if we fix PAY-231 and the CVE?" (projects 91 → 45, still No-Go because PLAT-88 still blocks)
   * "How many steps until v2.4.0 is Go?"
   * "Which components could be affected?"
   * "Record a No-Go for v2.4.0 in the demo workspace because the CVE is still open."
3. The agent calls the app's deterministic actions. The numbers match the Jira page exactly.

## 4. MCP from Claude Code or Cursor (optional)

1. An admin enables the tools: **Atlassian Administration → Apps → Sites → *your site* → Connected apps → Shipworthy → Tools**. Turn on the Shipworthy tools.
2. In Claude Code:
   ```bash
   claude mcp add --transport http shipworthy https://mcp.atlassian.com/forge/f53a123a-592d-4df4-8a84-c22536d07abf
   ```
   Run `/mcp` inside Claude Code to complete the OAuth 2.1 consent, then ask: *"Use shipworthy to analyze the blast radius of v2.4.0 in the demo workspace."*
3. In Cursor, add to `.cursor/mcp.json`:
   ```json
   { "mcpServers": { "shipworthy": { "url": "https://mcp.atlassian.com/forge/f53a123a-592d-4df4-8a84-c22536d07abf" } } }
   ```

Shipworthy's app ID is `f53a123a-592d-4df4-8a84-c22536d07abf`.

If a live tool reports `CONSENT_REQUIRED`, open Shipworthy once in Jira and allow access. This is a documented Atlassian limitation for third-party MCP clients. Demo-workspace tools work regardless.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Live data shows "Nothing linked" for pull requests or deployments | Dev tools are not connected to this Jira site. This is expected, and it lowers confidence rather than counting as safe |
| A live release with all work done is "Needs investigation" | Expected without connected dev tools. Mark the sources your site does not use as optional in **Policy settings** (Jira admins), then re-assess |
| Runbooks show "Not configured" | Connect the app to Confluence (install step 3) |
| Vulnerabilities / builds show "Not configured" | The optional Teamwork Graph persisted queries are not enabled on this installation (see ADMIN_GUIDE.md) |
| The agent is missing in Rovo | The site does not have Rovo activated |
| MCP tools show *Enabled* in Atlassian Administration, but the client reports that the app "is not allowed to expose its tools" | A known Atlassian issue for apps connected to both Jira and Confluence ([report](https://community.developer.atlassian.com/t/rovo-mcp-external-endpoint-returns-not-allowed-to-expose-its-tools-when-enable-tools-is-turned-on-while-the-app-is-connected-to-jira-confluence/103670)). Disconnect Confluence from the app, turn the tools off and on again, then reconnect Confluence; the tools keep working |

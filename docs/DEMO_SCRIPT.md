# Five-minute demo script

Uses the built-in demo workspace, so the demo is fully reproducible. Before recording, click **Reset demo** and close other tabs. Recommended: a Forge demo site (`forge site provision`) with Rovo, and Claude Code connected to the app's MCP endpoint.

| Time | Scene | What to show and say |
|---|---|---|
| **0:00–0:45** | Jira release dashboard | *"Release decisions today rely on checklists nobody maintains. Release Gatekeeper reads the engineering context already connected to Jira and gives every release an explainable Go/No-Go."* Open **Apps → Release Gatekeeper**, switch to **Demo workspace**, click **Assess 2 releases**. v2.4.0 turns **No-Go · 91 Critical · 3 blockers**; v2.5.0 is **Go · 4 Low**. Point out evidence coverage, confidence and last assessed. |
| **0:45–1:45** | Risky release | Click **Investigate v2.4.0**. Read the headline: *3 release-blocking risks*. Expand the CVE: what we found, why it matters, affected (`refunds-api`, `PAY-205`), next step, source and points. Show the PAY-231 and PLAT-88 blockers with owners, then *Potential risks*: unhealthy `ledger-service`, unmerged PR, stale runbook. Click `PAY-201` to show issue-level risk: *+33 pts, 36% of release risk, rank 1*. |
| **1:45–2:30** | Blast radius, path to Go, what-if | **Blast radius** tab: *"This is everything v2.4.0 touches. Red diamonds are blockers reaching in from outside the release."* Hover PAY-231 to trace it to PAY-201. **Remediation plan**: *"Steps 1–3 get us to Go with conditions, steps 1–5 to Go, and every step is re-scored by the engine, so caps hold."* Click **Select steps 1–3**: the what-if shows *91 → 23, No-Go → Go with conditions*. **Score breakdown**: weight × severity, caps, clamp, digest. *"Same evidence, same score, every time, in every interface."* Optionally **Simulate: resolve PAY-231** to apply a demo fix (*91 → 75*). |
| **2:30–3:30** | Rovo agent | Open Rovo Chat → **Release Gatekeeper**. Ask *"Is v2.4.0 in the demo workspace safe to deploy?"*, then *"What if we fix PAY-231 and the CVE?"*. The agent calls `simulate_release_fixes`: *91 → 45, still No-Go because PLAT-88 blocks PAY-202*. Then ask *"How many steps until it's Go?"*. Point out that the numbers match the Jira page because the agent calls the same deterministic engine and never does the arithmetic itself. |
| **3:30–4:30** | MCP from Claude Code | In a terminal: `claude` → *"Use release-gatekeeper to analyze the blast radius of v2.4.0 in the demo workspace and tell me the top three fixes."* Show the `analyze_release_blast_radius` tool call and the same score and blockers. Optionally run `check_runbook_freshness` for `ledger-service`. |
| **4:30–5:00** | Decision & audit | Back in Jira, open **Decisions**, choose **No-Go**, type *"Critical CVE open and PLAT-88 blocks reconciliation — re-check Thursday"*, record. Show the audit trail entry with actor, time, channel and assessment snapshot. Optionally show a decision recorded through Rovo labelled *via Rovo / MCP agent*. Close: *"Connected context, deterministic risk, one engine in Jira, Rovo and your IDE."* |

## Backup plan

* If Rovo or MCP is slow, cut to the Jira flow: everything in those scenes is also visible in the Jira UI.
* The local preview (`npm run dev:ui`, then open http://localhost:5173/#/demo) runs the same engine against the same demo data for B-roll.

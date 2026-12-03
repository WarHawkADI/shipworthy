# Five-minute demo script

Most of the demo uses the built-in demo workspace, so it is fully reproducible. One 30-second scene uses **live Jira data**, which proves the app is not a single hardcoded demo path: that is what the Technological Implementation criterion asks judges to check.

**Judging line to open with:** “Shipworthy is not another AI score. It turns connected engineering context into an evidence-bound decision, and it refuses to blur verified readiness with a projection or missing data.”

## Before recording

1. Use a Forge demo site with Rovo (`forge site provision`), with the app deployed and installed.
2. Seed the live project once: fill in `.env` (see `.env.example`), then `npm run seed:sandbox -- --apply` against a company-managed project, for example `SBX`. Note the two blocker keys it prints.
3. In Shipworthy, assess **v3.0.0 sandbox** once with **Live data** and confirm it is **No-Go** with two blockers. Keep a second browser tab open on the first blocker's work item in Jira.
4. Switch to **Demo workspace** and click **Reset demo**. Close other tabs and notifications.
5. Enable the MCP tools for the site and connect Claude Code (`claude mcp add …`, then `/mcp`).

## Script

| Time | Scene | What to show and say |
|---|---|---|
| **0:00–0:35** | Problem and dashboard | *"Every release ends with one question: is it worthy of shipping? Today the answer comes from checklists nobody maintains. Shipworthy reads the engineering context already connected to Jira and gives every release an explainable Go/No-Go."* Open **Apps → Shipworthy**, switch to **Demo workspace**, click **Assess 2 releases**. v2.4.0 turns **No-Go · 91 Critical · 3 blockers**; v2.5.0 is **Go · 4 Low**. Point out evidence coverage and confidence. |
| **0:35–1:20** | Risky release | Click **Investigate v2.4.0**. Read the headline: *3 release-blocking risks*. Expand the CVE: what we found, why it matters, affected (`refunds-api`, `PAY-205`), next step, source and points. Show the PAY-231 and PLAT-88 blockers with owners. Click `PAY-201` to show issue-level risk: *+33 pts, 36% of release risk, rank 1*. |
| **1:20–2:05** | Blast radius, path to Go, what-if | **Blast radius** tab: *"This is everything v2.4.0 touches. Red diamonds are blockers reaching in from outside the release."* Hover PAY-231 to trace it to PAY-201. **Remediation plan**: *"Steps 1–3 are projected to Go with conditions, steps 1–5 to Go, and every step is re-scored so caps hold."* Point at the "projection only" caveat. Click **Select steps 1–3**: the what-if shows *91 → 23, No-Go → Go with conditions*. *"Same evidence, same policy, same score, in every interface."* |
| **2:05–2:35** | **Live Jira data** | Switch to **Live data** in the `SBX` project. *"This is not the demo: it's a real Jira project read with my permissions."* Open **v3.0.0 sandbox**: **No-Go**, two real blocking links. In the other tab, move the first blocker to **Done**. Back in Shipworthy click **Re-assess**: one gate cleared, the score falls, and the **What changed** banner explains why (re-assessments less than 15 seconds apart reuse the previous result, so the earlier assessment from step 3 is what makes this work on camera). Optionally open the Evidence tab: pull requests are *Nothing linked*, which is shown as unverified, not as safe. |
| **2:35–3:25** | Rovo agent | Open Rovo Chat → **Shipworthy**. Ask *"Is v2.4.0 in the demo workspace safe to deploy?"*, then *"What if we fix PAY-231 and the CVE?"*. The agent calls `simulate_release_fixes`: *91 → 45, still No-Go because PLAT-88 blocks PAY-202*. Point out that the numbers match the Jira page because the agent calls the same deterministic engine and never does the arithmetic itself. |
| **3:25–4:10** | MCP from Claude Code | In a terminal: `claude` → *"Use shipworthy to analyze the blast radius of v2.4.0 in the demo workspace and tell me the top three fixes."* Show the `analyze_release_blast_radius` tool call and the same score and blockers. |
| **4:10–5:00** | Decision, audit and brief | Back in Jira, open **Decisions** on v2.4.0, choose **No-Go**, type *"Critical CVE open and PLAT-88 blocks reconciliation — re-check Thursday"*, and record. Explain that the server binds the decision to this exact assessment and rejects it if the evidence changed while the form was open. Show the audit entry with actor, time, channel and snapshot. Click **Copy brief** and paste into a Confluence page: verdict, blockers, path to Go and decision in one paste. Close: *"Connected context, explicit uncertainty, deterministic risk — one evidence contract in Jira, Rovo and your IDE."* |

## Optional cut-ins (if a scene runs short)

* **Optional evidence sources** (15 s): in **How scoring works → Policy settings**, tick the sources the sandbox site does not use and re-assess **v3.1.0 sandbox**: *Needs investigation → Go*, with those sources labelled *Optional* on the Evidence tab. *"Missing evidence never passes silently; waiving a source is an explicit, versioned policy decision."*
* **Simulate: resolve PAY-231** in the demo workspace applies a demo fix (*91 → 75*) with a finding-by-finding delta.
* Ask Rovo *"Give me a brief I can paste into Confluence"*: it returns the same Markdown as **Copy brief**.

## Backup plan

* If Rovo or MCP is slow, cut to the Jira flow: everything in those scenes is also visible in the Jira UI.
* The local preview (`npm run dev:ui`, then open http://localhost:5173/#/demo) runs the same engine against the same demo data for B-roll.

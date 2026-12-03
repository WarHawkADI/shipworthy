# Competition submission (Codegeist 2026)

- **Project name:** Shipworthy
- **Elevator pitch** (187 of 200 characters): Is this Jira release worthy of shipping? A deterministic Go/No-Go, its blast radius and the shortest path to Go, in Jira, Rovo and your IDE via MCP. Missing evidence never counts as safe.
- **Thumbnail:** [images/devpost-thumbnail.png](images/devpost-thumbnail.png) (1800 × 1200, 3:2, PNG, 0.66 MB), built from the app's real blast-radius map and path to Go for the demo release v2.4.0
- **The name:** a ship is *seaworthy* when it is fit to sail. Shipworthy asks the same of a release, and answers with evidence.
- **Category:** Apps for Software Teams
- **Bonus prizes:** Best Agents (Rovo), Best app with Atlassian MCP, Best Teamwork Graph integration
- **Deadline:** 22 Dec 2026, 12:00 PM PT (23 Dec, 01:30 IST)

## Checklist

- [x] Forge CLI runs on Node 22.23.5 (portable copy in the git-ignored `.tools/`); `npm run preflight` reports no blockers
- [x] Registered (app `f53a123a-592d-4df4-8a84-c22536d07abf`) and deployed to production on 4 Dec 2026: `forge lint` clean, reported eligible for Runs on Atlassian
- [x] Installed on the demo site `one-atlas-cnke.atlassian.net` (Jira and Confluence; site active until 3 Mar 2027)
- [x] **Sharing** installation link created (Try it out link 4 below). Avoid redeploying after **5 Jan 2027**, when `app.rovo` metadata becomes mandatory and the current CLI cannot add it
- [ ] Seed the live sandbox project for the video's live-data scene (`npm run seed:sandbox -- --apply`, see ADMIN_GUIDE.md)
- [ ] Install from the link on a clean site and run through JUDGE_SETUP.md end to end
- [ ] Optional: enable MCP tools on the demo site (skipped for now; see the Atlassian issue in KNOWN_LIMITATIONS.md)
- [x] Demo video, captions and the 11-image gallery are produced (kept in the separate submission media folder, not in this repo). The video is recorded from the app's UI with the demo workspace
- [ ] After deploying, record short real clips of the Jira sidebar, Rovo Chat and Claude Code (DEMO_SCRIPT.md scenes) and splice them in, so judges see the app running in Jira, Rovo and MCP
- [ ] Upload the video to YouTube as **Public** with the captions file
- [ ] Fill in the Devpost form: description (below), video, installation link, testing instructions (JUDGE_SETUP.md), category, bonus write-ups (below), how Forge is used
- [x] App ID added to the MCP instructions in JUDGE_SETUP.md and the README
- [ ] Add `app.rovo` metadata as soon as the Forge CLI accepts it (required for deployments after 5 Jan 2027)

## Competitive thesis

**Shipworthy is not an AI score pasted on a dashboard. It is an evidence contract for release decisions.**

It can say “No-Go,” “projected Go with conditions,” and “needs investigation” without blurring the three into one green answer. The score is deterministic, the policy and collection configuration are versioned, missing evidence cannot pass, what-if is an explicitly conditional projection, and a human decision is rejected if the evidence changed after review.

| Judging criterion | What judges can verify in the demo |
|---|---|
| Technological implementation | One pure engine across Jira, Rovo and MCP; Forge-only architecture; Teamwork Graph and Confluence adapters; immutable, concurrent-safe cache; 247 automated tests |
| Design | Evidence-first dashboard, explainable findings, issue-level attribution, interactive blast-radius map plus semantic text view, conditional Path to Go, accessible states |
| Potential impact | Replaces stale meeting checklists with the connected evidence teams already produce and creates an append-only accountability trail |
| Innovation | Counterfactual remediation with capped scoring, a visible uncertainty boundary, policy/evidence version checks, and decisions bound to the exact reviewed assessment |
| Presentation | One reproducible synthetic workspace, 5-minute engineer → release-manager narrative, identical Rovo/MCP answers, and B-roll-friendly local preview |

## Devpost: About the project

Paste everything between the lines into **About the project**. Devpost renders Markdown and LaTeX.

---

## Inspiration

Every release ends with the same question: **is it safe to ship?**

The answer is never in one place. It's in blocking links between Jira work items, in pull requests that haven't merged, in a pipeline that went red on Tuesday, in a security scanner, and in a runbook nobody has touched since the last re-org. So teams hold a release meeting, someone walks through a checklist, and the decision rests on memory and gut feel.

AI assistants can make this worse in quieter ways. They do arithmetic nobody can check. They read a disconnected integration as "no problems found". And they let *"if we fix this"* sound like *"it's fixed"*.

Atlassian already connects most of that evidence to Jira through Teamwork Graph. What was missing was a way to turn it into a release decision that still holds up afterwards, when someone asks *why did we ship that?*

## What it does

Shipworthy assesses every Jira release (fix version) and answers four questions:

- **Can we ship?** A deterministic 0–100 risk score and one of four verdicts: **Go**, **Go with conditions**, **Needs investigation** or **No-Go**, shown with evidence coverage and confidence.
- **Why not?** Explainable findings: what was found, why it matters, what it affects, the next step, the source, and the exact points it adds.
- **What does it touch?** An interactive **blast-radius map** of the components and work items in the release and the blockers reaching in from outside it, with an equivalent keyboard-accessible text view.
- **What gets us to Go?** A remediation plan ordered by the exact score reduction of each fix, the projected verdict after each step, and a live **what-if** that re-scores any combination of fixes.

Then it closes the loop. A release manager records **Go or No-Go with a justification** in an append-only audit trail, bound to the exact assessment they reviewed. **Copy brief** turns the whole picture into Markdown for a Confluence page, a Jira comment or a pull request. And a **Release risk** issue panel shows every work item its share of the release's risk.

In the demo workspace, v2.4.0 is **No-Go at 91**: a critical CVE in `refunds-api` and two blockers outside the release. Steps 1–3 of the plan project it to **Go with conditions at 23**, and steps 1–5 to **Go at 5**. Work item PAY-201 alone carries 36% of the risk.

**One engine, three ways in:**

- **Jira** (`jira:projectPage`, `jira:issuePanel`): the release dashboard, release detail, issue panel and admin policy settings.
- **Rovo** (`rovo:agent`, `rovo:skill`, seven `action` modules): ask *"Is v2.4.0 safe to deploy?"* or *"What if we fix PAY-231 and the CVE?"*
- **MCP** (`rovo:mcp`): the same seven tools in Claude Code, Cursor or any MCP client, with the caller's permissions.

Ask the agent *"what if we fix PAY-231 and the CVE?"* and it calls `simulate_release_fixes`: **91 → 45, still No-Go, because PLAT-88 still blocks PAY-202.** Those are the same numbers as the Jira page, because the agent calls the engine and never does the arithmetic itself.

## How we built it

**Atlassian Forge, and nothing else.** Two Jira modules, seven `action` modules shared by the Rovo agent and the MCP server, a `rovo:skill` with reference files, Forge KVS for storage, and a React 19 Custom UI. There are no external servers, no egress and only read-only scopes. Every product read uses `asUser()` with no `asApp()` fallback, so nobody sees evidence through Shipworthy that they couldn't open in Jira.

**Teamwork Graph API** supplies the development context for each work item in a release: pull requests and deployments through curated queries, and vulnerabilities and builds through persisted Cypher queries, each behind a granular `read:graph:*` scope. The client handles Relay pagination, errors returned inside HTTP 200 responses, partial results and 429 back-off. Jira REST provides versions, JQL search, issue links, components and permission checks, and Confluence CQL finds runbooks.

**A pure, deterministic scoring engine.** Each finding \\( f \\) in category \\( c \\) earns the category's weight times a severity multiplier. Each category is capped, and the total is clamped to 100:

$$\text{risk} = \min\left(100,\ \sum_{c} \min\left(\text{cap}_c,\ \sum_{f \in c} w_c \cdot m_{\text{sev}(f)}\right)\right)$$

Gates (a critical blocker, a critical open vulnerability, a failed production deployment) force No-Go. Verdicts are evaluated in a fixed order, and too little evidence forces *Needs investigation* even when the score is low. Remediation impact is counterfactual: we re-score without each fix instead of subtracting its points, because caps make the arithmetic non-additive.

**One engine behind every surface.** The Jira UI, the agent and the MCP tools call the same service, and a test asserts that all three report the same score.

**Built to be trusted in production.** Caches are versioned by policy and evidence configuration. Immutable assessment candidates stop a slow collection from overwriting fresher evidence. A per-invocation time budget degrades to partial evidence instead of failing. And a decision is rejected if the assessment changed while the form was open.

**247 automated tests** run in CI: scoring scenarios, projections and caps, every adapter's failure modes, storage concurrency, decision races, security, and the UI rendered against the real engine with axe-core WCAG 2.1 AA checks. The manifest is validated and the backend is bundled offline with Atlassian's own tooling.

## Challenges we ran into

**Missing data must never look safe.** Release tooling often passes a release when an integration is disconnected. We separated *nothing linked* from *couldn't check*: every source reports one of six states, gaps lower confidence, and too little evidence forces *Needs investigation*.

**But a strict gate still has to be adoptable.** That rule meant a team with no CI connected to Jira could never reach Go. Lowering the global confidence bar would hide every gap, so admins can mark individual sources optional instead. Only *not configured* and *nothing linked* are waived; errors and partial results never are. Our own property test then caught a subtle bug: confidence is a weighted average, so leaving a source out could *lower* it when the other sources had failed (0.34 → 0.32). Confidence now takes the higher of the two calculations, so a waiver can never lower it.

**Caps make remediation math non-additive.** In v2.4.0, fixing either of the two capped blockers on its own removes 18 points, but fixing both removes 40, not 36. So the path to Go re-scores from scratch, cumulatively, at every step.

**Forge time limits.** Collecting evidence for up to 300 work items across three APIs has to fit inside one invocation. A single time budget governs Jira pagination, Teamwork Graph lookups, Confluence searches and retries, and when it runs out, the report says exactly what wasn't checked.

**Teamwork Graph for new apps** allows only curated or persisted queries, runs as the user only, and returns empty results rather than errors when a scope is disabled. We designed the coverage model around those facts instead of working around them.

## Accomplishments that we're proud of

- The same score, verdict and path to Go in Jira, Rovo and MCP, enforced by a test.
- A what-if an LLM can't fake: *fixing PAY-231 and the CVE takes v2.4.0 from 91 to 45, still No-Go because PLAT-88 blocks PAY-202.*
- Decisions that can't be silently attached to evidence the reviewer never saw.
- A blast-radius map you can explore from the keyboard, with an equivalent text view.
- A scoring model simple enough to explain on one screen, backed by 247 tests.

## What we learned

- *Nothing linked* and *couldn't check* are different facts, and a release tool has to say which one it means.
- AI agents are at their best as narrators of deterministic results. Ours is forbidden from computing anything, which makes it more useful, not less.
- Designing around platform constraints (user-only graph access, persisted queries, invocation limits) produced a cleaner architecture than any workaround would have.

## What's next for Shipworthy

- Follow transitive dependency chains, and aggregate releases that span projects.
- Component health from a supported service-catalog source.
- Re-assess automatically on deployment events, and post the verdict to the release's Confluence page.
- A listing on the Atlassian Marketplace.

---

## Devpost: Built with

Add these tags one by one (22 of 25):

`atlassian-forge`, `jira`, `rovo`, `mcp`, `teamwork-graph`, `confluence`, `typescript`, `react`, `node.js`, `vite`, `graphql`, `cypher`, `jql`, `cql`, `forge-kvs`, `forge-custom-ui`, `rest-api`, `svg`, `vitest`, `axe-core`, `eslint`, `github-actions`

## Devpost: "Try it out" links

1. **Browser demo**: <https://warhawkadi.github.io/shipworthy/#/demo> (the real UI and engine on the demo workspace; nothing to install)
2. **Source code**: <https://github.com/WarHawkADI/shipworthy>
3. **Judge setup**: <https://github.com/WarHawkADI/shipworthy/blob/main/docs/JUDGE_SETUP.md>
4. **Install in Jira** (Forge Sharing link, Jira with optional Confluence): <https://developer.atlassian.com/console/install/f53a123a-592d-4df4-8a84-c22536d07abf?signature=AYABeD73bjcaCOLP%2FO9uGJWMm50AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBEHCVEtmajVEb969bLtizzgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPGRW5caLhflEJb%2BUgIBEIA7L%2B%2FnL8vlrOG1GXqQ5obYgUa8sevuMHaHd2dNRzKgMJe5vKRascoH0JusdB0FiP4RptrW63lbLT8mdcoAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHr8tca8P%2FMEJi446raGhf5AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMG4Ape2bQnDm7uWKVAgEQgDuhJXul3Tynplkv9VNWhnE%2FLDSxvt4e1i4gOaklfD2zmQ9JByuDZ1Y7Bjd0g3Ewgi73%2B%2FCBS9yCmsv9OgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAe6M62CYN3YH8uGXZMar4dIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyn6Zuf8jZm9uhzraECARCAO2H0wreublk%2BIeTgsszukW1iStU3VjyTJrlHj6ftQANcTRi9Qu3DjGrpYYOZzDjVCYhRft%2FE5TzvQ4S4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAEIV9Rm9yfs3gplQY6JKYXb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIlYaDfLm%2F1aaCbzssRrSILzXJGGUB9svb%2BeX4bhuHDugGb2ZJ5Zh9ZSTwKMz%2BTNk74yflrCSukgkACrERju05NYj0%3D&product=jira&product=confluence>

## Bonus write-ups

**Best Agents (Rovo):** `rovo:agent` *Shipworthy*, with seven deterministic actions and the reusable `rovo:skill` `release-readiness-audit` (SKILL.md and reference files: scoring model, answer templates, tools). The agent is instructed never to compute scores, to treat missing evidence as unverified, to label demo data, and to confirm before recording decisions. It answers "what if" and "how do we get to Go" questions with engine projections (`simulate_release_fixes`, `pathToGo`) instead of LLM guesses.

**Best app with Atlassian MCP:** The `rovo:mcp` module exposes `analyze_release_blast_radius`, `get_release_readiness_report`, `simulate_release_fixes`, `check_runbook_freshness`, `record_release_decision`, `list_releases` and `get_issue_release_risk`. These are the same handlers as Rovo and run with the caller's permissions (`asUser`, no `asApp` fallback). Setup for Claude Code and Cursor is in JUDGE_SETUP.md.

**Best Teamwork Graph integration:** The app consumes the Teamwork Graph API to discover pull requests, deployments, vulnerabilities and builds linked to every work item in a release. It uses curated queries plus persisted Cypher, granular scopes, error-in-200 handling, pagination, partial-result reporting, provenance on every evidence item, and an evidence-coverage model so graph gaps lower confidence instead of hiding risk.

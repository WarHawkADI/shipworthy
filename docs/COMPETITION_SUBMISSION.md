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
| Technological implementation | One pure engine across Jira, Rovo and MCP; Forge-only architecture; Teamwork Graph and Confluence adapters; immutable, concurrent-safe cache; exact `BigInt`-DP Owen-Shapley, Tarjan SCC, leaky Noisy-OR `[L, U]` bounds, monotone Pareto recourse, RFC 9162 Merkle log + SLSA VSA certificates; 277 automated tests |
| Design | Evidence-first dashboard, sound `[R_min, R_max]` interval & Subjective Logic bar, explainable findings, interactive blast-radius map + semantic text view + graph intelligence, Fix-vs-Descope Pareto frontier, accessible states |
| Potential impact | Replaces stale meeting checklists with connected engineering evidence, quantifies exact minimum-effort Fix-vs-Descope paths to ship safely, and produces offline-verifiable audit proofs |
| Innovation | Exact Owen-Shapley attribution under caps/clamping, one-sided Subjective Logic epistemic bounds, Picard-closed release descoping, and RFC 9162 Merkle-verified decisions bound to SLSA VSA digests |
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

Shipworthy assesses every Jira release (fix version) and answers five questions:

- **Can we ship?** A deterministic 0–100 risk score and one of four verdicts: **Go**, **Go with conditions**, **Needs investigation** or **No-Go**, shown with evidence coverage and confidence.
- **Why not?** Explainable findings: what was found, why it matters, what it affects, the next step, the source, and the exact points it adds.
- **What does it touch?** An interactive **blast-radius map** of the components and work items in the release and the blockers reaching in from outside it, with an equivalent keyboard-accessible text view.
- **What gets us to Go?** A remediation plan ordered by the exact score reduction of each fix, the projected verdict after each step, and a live **what-if** that re-scores any combination of fixes.
- **What is the fastest way to ship?** The exact minimum-effort and minimum-step fix plans, and **Fix-vs-Descope** trade-offs: which work items to move to the next version so the rest can ship sooner.

Then it closes the loop. A release manager records **Go or No-Go with a justification** in an append-only log, bound to the exact assessment they reviewed and to the SHA-256 digest of its readiness certificate, and chained into an RFC 9162 Merkle log that anyone can re-verify offline. **Copy brief** turns the whole picture into Markdown for a Confluence page, a Jira comment or a pull request. And a **Release risk** issue panel shows every work item its share of the release's risk.

In the demo workspace, v2.4.0 is **No-Go at 91**: a critical CVE in `refunds-api` and two blockers outside the release. Steps 1–3 of the plan project it to **Go with conditions at 23**, and steps 1–5 to **Go at 5**. Or move PAY-201 and PAY-202 to the next version: then one fix, the CVE patch, ships the other ten work items as **Go with conditions at 15**. Work item PAY-201 alone carries 36% of the risk.

**One engine, three ways in:**

- **Jira** (`jira:projectPage`, `jira:issuePanel`): the release dashboard, release detail, issue panel and admin policy settings.
- **Rovo** (`rovo:agent`, `rovo:skill`, nine `action` modules): ask *"Is v2.4.0 safe to deploy?"*, *"What if we fix PAY-231 and the CVE?"* or *"What is the fastest way to ship v2.4.0?"*
- **MCP** (`rovo:mcp`): the same nine tools in Claude Code, Cursor or any MCP client, with the caller's permissions.

Ask the agent *"what if we fix PAY-231 and the CVE?"* and it calls `simulate_release_fixes`: **91 → 45, still No-Go, because PLAT-88 still blocks PAY-202.** Those are the same numbers as the Jira page, because the agent calls the engine and never does the arithmetic itself.

## How we built it

**Atlassian Forge, and nothing else.** Two Jira modules, nine `action` modules shared by the Rovo agent and the MCP server, a `rovo:skill` with reference files, Forge KVS for storage, and a React 19 Custom UI. There are no external servers, no egress and only read-only scopes. Every product read uses `asUser()` with no `asApp()` fallback, so nobody sees evidence through Shipworthy that they couldn't open in Jira.

**Teamwork Graph API** supplies the development context for each work item in a release: pull requests and deployments through curated queries, and vulnerabilities and builds through persisted Cypher queries, each behind a granular `read:graph:*` scope. The client handles Relay pagination, errors returned inside HTTP 200 responses, partial results and 429 back-off. Jira REST provides versions, JQL search, issue links, components and permission checks, and Confluence CQL finds runbooks.

**A pure, deterministic scoring engine.** Each finding \\( f \\) in category \\( c \\) earns the category's weight times a severity multiplier. Each category is capped, and the total is clamped to 100:

$$\text{risk} = \min\left(100,\; \sum_ {c} \min\left(\text{cap}_ c,\; \sum_ {f \in c} w_ c \cdot m_ {\text{sev}(f)}\right)\right)$$

Gates (a critical blocker, a critical open vulnerability, a failed production deployment) force No-Go. Verdicts are evaluated in a fixed order, and too little evidence forces *Needs investigation* even when the score is low. Remediation impact is counterfactual: we re-score without each fix instead of subtracting its points, because caps make the arithmetic non-additive.

**Analytics with guarantees.** Category and finding attribution uses exact Owen–Shapley values computed with BigInt dynamic programming, so the shares add up exactly even when caps and the clamp bind; work-item values are exact up to 14 risky items and use deterministic, seeded sampling beyond that. When sources are unverified, the score carries a sound risk interval. Blocking chains are followed up to three hops, with Tarjan's algorithm for blocking cycles and Noisy-OR cascade bounds. An exact Pareto search finds the cheapest fix plans and checks each one is irredundant, and Fix-vs-Descope plans keep dependent work together.

**Decisions you can verify without trusting us.** Each decision is canonicalised with RFC 8785, hashed into an RFC 9162 Merkle tree and bound to an in-toto/SLSA verification summary of the assessment. **Copy VSA proof** exports a bundle, and `scripts/verify-certificate.mjs` re-checks it with Node's own crypto, independently of the app's code.

**One engine behind every surface.** The Jira UI, the agent and the MCP tools call the same service, and a test asserts that all three report the same score.

**Built to be trusted in production.** Caches are versioned by policy and evidence configuration. Immutable assessment candidates stop a slow collection from overwriting fresher evidence. A per-invocation time budget degrades to partial evidence instead of failing. And a decision is rejected if the assessment changed while the form was open.

**277 automated tests** run in CI: scoring scenarios, projections and caps, brute-force cross-checks of the Shapley, interval, graph and recourse maths, Merkle proofs re-verified with `node:crypto`, every adapter's failure modes, storage concurrency, decision races, security, and the UI rendered against the real engine with axe-core WCAG 2.1 AA checks. The manifest is validated and the backend is bundled offline with Atlassian's own tooling.

## Challenges we ran into

**Missing data must never look safe.** Release tooling often passes a release when an integration is disconnected. We separated *nothing linked* from *couldn't check*: every source reports one of six states, gaps lower confidence, and too little evidence forces *Needs investigation*.

**But a strict gate still has to be adoptable.** That rule meant a team with no CI connected to Jira could never reach Go. Lowering the global confidence bar would hide every gap, so admins can mark individual sources optional instead. Only *not configured* and *nothing linked* are waived; errors and partial results never are. Our own property test then caught a subtle bug: confidence is a weighted average, so leaving a source out could *lower* it when the other sources had failed (0.34 → 0.32). Confidence now takes the higher of the two calculations, so a waiver can never lower it.

**Caps make remediation math non-additive.** In v2.4.0, fixing either of the two capped blockers on its own removes 18 points, but fixing both removes 40, not 36. So the path to Go re-scores from scratch, cumulatively, at every step.

**Forge time limits.** Collecting evidence for up to 300 work items across three APIs has to fit inside one invocation. A single time budget governs Jira pagination, Teamwork Graph lookups, Confluence searches and retries, and when it runs out, the report says exactly what wasn't checked.

**Exact maths at Forge speed.** The first version of work-item attribution re-scored every coalition from scratch, so a 300-item release took about 3 seconds to assess: too much of a Forge invocation's time budget. Scoring coalitions incrementally, in the same order and with the same rounding, made it 76 times faster, and a test checks the results are bit-identical to the old algorithm. The whole assessment now takes about half a second.

**Teamwork Graph for new apps** allows only curated or persisted queries, runs as the user only, and returns empty results rather than errors when a scope is disabled. We designed the coverage model around those facts instead of working around them.

## Accomplishments that we're proud of

- The same score, verdict and path to Go in Jira, Rovo and MCP, enforced by a test.
- A what-if an LLM can't fake: *fixing PAY-231 and the CVE takes v2.4.0 from 91 to 45, still No-Go because PLAT-88 blocks PAY-202.*
- Decisions that can't be silently attached to evidence the reviewer never saw.
- A blast-radius map you can explore from the keyboard, with an equivalent text view.
- A fastest-path answer an LLM can't fake either: the cheapest route to Go, checked irredundant, and what descoping saves.
- A decision log you can verify without trusting the app: Merkle proofs re-checked offline with Node's own crypto.
- A scoring model simple enough to explain on one screen, backed by 277 tests.

## What we learned

- *Nothing linked* and *couldn't check* are different facts, and a release tool has to say which one it means.
- AI agents are at their best as narrators of deterministic results. Ours is forbidden from computing anything, which makes it more useful, not less.
- Designing around platform constraints (user-only graph access, persisted queries, invocation limits) produced a cleaner architecture than any workaround would have.

## What's next for Shipworthy

- Follow dependency chains beyond three hops and across projects, and aggregate releases that span projects.
- Let an external CI job witness decision-log checkpoints, closing the storage-operator trust gap (Runs on Atlassian forbids egress, so the app cannot publish them itself).
- Component health from a supported service-catalog source.
- Re-assess automatically on deployment events, and post the verdict to the release's Confluence page.
- A listing on the Atlassian Marketplace.

---

## Devpost: Built with

Add these tags one by one (25 of 25):

`atlassian-forge`, `jira`, `rovo`, `mcp`, `teamwork-graph`, `confluence`, `typescript`, `react`, `node.js`, `vite`, `graphql`, `cypher`, `jql`, `cql`, `forge-kvs`, `forge-custom-ui`, `rest-api`, `svg`, `vitest`, `axe-core`, `eslint`, `github-actions`, `merkle-tree`, `in-toto`, `slsa`

## Devpost: "Try it out" links

1. **Browser demo**: <https://warhawkadi.github.io/shipworthy/#/demo> (the real UI and engine on the demo workspace; nothing to install)
2. **Source code**: <https://github.com/WarHawkADI/shipworthy>
3. **Judge setup**: <https://github.com/WarHawkADI/shipworthy/blob/main/docs/JUDGE_SETUP.md>
4. **Install in Jira** (Forge Sharing link, Jira with optional Confluence): <https://developer.atlassian.com/console/install/f53a123a-592d-4df4-8a84-c22536d07abf?signature=AYABeD73bjcaCOLP%2FO9uGJWMm50AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBEHCVEtmajVEb969bLtizzgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPGRW5caLhflEJb%2BUgIBEIA7L%2B%2FnL8vlrOG1GXqQ5obYgUa8sevuMHaHd2dNRzKgMJe5vKRascoH0JusdB0FiP4RptrW63lbLT8mdcoAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHr8tca8P%2FMEJi446raGhf5AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMG4Ape2bQnDm7uWKVAgEQgDuhJXul3Tynplkv9VNWhnE%2FLDSxvt4e1i4gOaklfD2zmQ9JByuDZ1Y7Bjd0g3Ewgi73%2B%2FCBS9yCmsv9OgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAe6M62CYN3YH8uGXZMar4dIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyn6Zuf8jZm9uhzraECARCAO2H0wreublk%2BIeTgsszukW1iStU3VjyTJrlHj6ftQANcTRi9Qu3DjGrpYYOZzDjVCYhRft%2FE5TzvQ4S4AgAAAAAMAAAQAAAAAAAAAAAAAAAAAEIV9Rm9yfs3gplQY6JKYXb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIlYaDfLm%2F1aaCbzssRrSILzXJGGUB9svb%2BeX4bhuHDugGb2ZJ5Zh9ZSTwKMz%2BTNk74yflrCSukgkACrERju05NYj0%3D&product=jira&product=confluence>

## Devpost: Additional info (judges only)

### App ID

```
ari:cloud:ecosystem::app/f53a123a-592d-4df4-8a84-c22536d07abf
```

### Testing instructions

```
Shipworthy needs no data setup: it includes a clearly labelled demo workspace with synthetic data.

INSTALL (2 min)
1. Open the installation link, choose your site, select Jira and approve the read-only scopes. Installing apps with Teamwork Graph scopes requires an organization admin.
2. Optional: open the link again and choose Confluence to enable runbook checks.

TRY IT IN JIRA (3 min)
1. Open any Jira project, then Apps > Shipworthy in the project sidebar. On first open, click Allow access.
2. Switch Data source to Demo workspace and click Assess 2 releases. v2.4.0 is No-Go (risk 91); v2.5.0 is Go (risk 4).
3. Click Investigate on v2.4.0:
   - Findings: each blocker shows what was found, why it matters, what is affected and the next step.
   - Blast radius: hover PAY-231 to trace what it blocks; click PAY-201 to see its share of the risk (36%).
   - Remediation plan: click "Select steps 1-3". The what-if shows 91 -> 23, No-Go -> Go with conditions. Below it, "Optimal recourse & Fix-vs-Descope" shows the cheapest plans and that descoping PAY-201 and PAY-202 leaves a single fix.
   - Findings: click "Simulate: resolve PAY-231". The release is re-assessed (91 -> 75) and "What changed" explains why.
   - Decisions: record a No-Go with a reason. The RFC 9162 Merkle log shows as verified. "Copy VSA proof" exports a bundle that node scripts/verify-certificate.mjs re-checks offline.
4. The same work-item view (click PAY-201 anywhere) appears as the "Release risk" issue panel on work items.
5. Click Reset demo in the top banner to start over.

ROVO (1 min, Rovo-enabled site)
Reset the demo first if you simulated fixes. Open Rovo Chat and choose the Shipworthy agent. Ask "Is v2.4.0 in the demo workspace safe to deploy?", then "What if we fix PAY-231 and the CVE?". Expected: 91 -> 45, still No-Go because PLAT-88 still blocks PAY-202, the same numbers as the Jira page. Then "What is the fastest way to ship v2.4.0?" (optimize_release_plan).

MCP (optional)
An admin enables the tools: admin.atlassian.com > Apps > Sites > your site > Connected apps > Shipworthy > Tools. Then in Claude Code: claude mcp add --transport http shipworthy https://mcp.atlassian.com/forge/f53a123a-592d-4df4-8a84-c22536d07abf and run /mcp. Known Atlassian issue: if the client says the app "is not allowed to expose its tools", disconnect Confluence from the app, turn the tools off and on again, then reconnect Confluence.

LIVE DATA
Switch to Live data in any project with versions. Without development tools connected to Jira, a finished release shows Needs investigation, because missing evidence never counts as safe. Jira admins can mark unused sources as optional under How scoring works > Policy settings.

NO TIME TO INSTALL?
Browser demo (same UI and engine, demo data): https://warhawkadi.github.io/shipworthy/#/demo
Full guide: https://github.com/WarHawkADI/shipworthy/blob/main/docs/JUDGE_SETUP.md
```

### Main technology requirement

```
Shipworthy is built entirely on Atlassian Forge: no external servers, no egress, read-only scopes, and every product read made as the signed-in user (asUser). Atlassian reported the deployed version as eligible for the Runs on Atlassian program. It integrates with:

- Jira: a jira:projectPage (release dashboard and release detail) and a jira:issuePanel (each work item's share of its release's risk). Jira REST supplies versions, JQL search, issue links, components and permission checks.
- Teamwork Graph: finds the pull requests and deployments linked to every work item in a release (curated queries) and its vulnerabilities and builds (persisted Cypher queries), with granular read:graph scopes. This evidence drives the risk score and the evidence-coverage model.
- Rovo: a rovo:agent (Shipworthy) and a rovo:skill (release-readiness-audit), backed by nine action modules that call the deterministic engine, including a what-if simulator, a release-plan optimiser and an audit-log verifier. The agent explains results; it never computes them.
- Atlassian MCP: a rovo:mcp server exposing the same nine actions to Claude Code, Cursor or any MCP client, with the caller's permissions.
- Confluence (optional): finds runbooks by label with CQL and flags missing or stale ones.
- Forge platform: Custom UI (React), Forge functions, and Forge storage (KVS) for the assessment cache, policy settings and the append-only Go/No-Go audit trail.
```

### Why this track (Apps for Software Teams)

```
Shipworthy is built for the moment a software team decides whether to ship. It reads the engineering context teams already connect to Jira (blocking links, pull requests, builds, deployments, vulnerabilities, component ownership and runbooks) and turns it into a deterministic Go/No-Go for every Jira release, with its blast radius and the shortest path to Go. Its users are engineers, tech leads and release managers, and it meets them where they already work: in Jira, in Rovo, and in their IDE through MCP.
```

### Experience building with Forge

```
What worked well: one manifest gave us a Jira project page, an issue panel, a Rovo agent and skill, and an MCP server. The nine action modules are shared by Rovo and MCP, so every surface runs the same deterministic engine and reports the same score. asUser() made permission-correct reads straightforward, Forge storage was enough for caching and an append-only audit trail, and offline manifest validation plus the CLI's own bundler let us test everything in CI before deploying. The first production deploy passed forge lint and was reported eligible for Runs on Atlassian.

What we struggled with: Teamwork Graph for new apps allows only curated or persisted queries, and a disabled scope returns empty results rather than an error, so we built a coverage model that separates "nothing linked" from "couldn't check". Forge's invocation time limits meant one shared time budget for all evidence collection. On Windows, forge login could not save credentials when Git's whoami.exe came before the Windows one on PATH. We also hit the acknowledged MCP exposure issue for apps connected to both Jira and Confluence, and app.rovo metadata becomes mandatory on 5 Jan 2027 while the current CLI schema still rejects it.

What we would improve: a supported way for Jira apps to read component health, CLI support for app.rovo, clearer errors from the Windows credential store, and a way to test Rovo agents and MCP tools locally before deploying.
```

### AI tools used

```
Claude Code (Anthropic's Claude) as a coding assistant for implementation, tests, debugging and documentation. Kokoro, an open-weights text-to-speech model, for the demo video's narration.
```

## Bonus write-ups

**Best Agents (Rovo):** `rovo:agent` *Shipworthy*, with nine deterministic actions and the reusable `rovo:skill` `release-readiness-audit` (SKILL.md and reference files: scoring model, answer templates, tools). The agent never computes scores or plans by hand: it calls `simulate_release_fixes` for what-if arithmetic, `optimize_release_plan` for exact Pareto recourse and Picard-closed Fix-vs-Descope trade-offs, `verify_audit_trail` for RFC 9162 Merkle proofs and SLSA VSA certificates, and binds `record_release_decision` to the reviewed `expectedCertificateDigest`.

**Best app with Atlassian MCP:** The `rovo:mcp` module exposes all nine tools (`analyze_release_blast_radius`, `get_release_readiness_report`, `simulate_release_fixes`, `optimize_release_plan`, `verify_audit_trail`, `check_runbook_freshness`, `record_release_decision`, `list_releases`, `get_issue_release_risk`), including pull-based cryptographic audit witnessing (`verify_audit_trail`) without violating Forge's zero-egress requirement. These are the same handlers as Rovo and run with the caller's permissions (`asUser`, no `asApp` fallback). Setup for Claude Code and Cursor is in JUDGE_SETUP.md.

**Best Teamwork Graph integration:** The app consumes the Teamwork Graph API to discover pull requests, deployments, vulnerabilities and builds linked to every work item in a release. It uses curated queries plus persisted Cypher, granular scopes, error-in-200 handling, pagination, partial-result reporting, provenance on every evidence item, and an evidence-coverage model so graph gaps lower confidence instead of hiding risk.

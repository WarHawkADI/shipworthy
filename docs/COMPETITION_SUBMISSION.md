# Competition submission (Codegeist 2026)

**Category:** Apps for Software Teams
**Bonus prizes:** Best Agents (Rovo), Best app with Atlassian MCP, Best Teamwork Graph integration
**Deadline:** 22 Dec 2026, 12:00 PM PT (23 Dec, 01:30 IST)

## Checklist

- [ ] `forge register`, `forge deploy -e production`, then create a **Sharing** installation link (Developer console → app → Distribution)
- [ ] Install from the link on a clean site and run through JUDGE_SETUP.md end to end
- [ ] Enable MCP tools on the demo site and connect Claude Code (for the video)
- [ ] Record the video (under 5 minutes, public YouTube) following DEMO_SCRIPT.md
- [ ] Fill in the Devpost form: description (below), video, installation link, testing instructions (JUDGE_SETUP.md), category, bonus write-ups (below), how Forge is used
- [ ] Add the app ID UUID to the testing instructions for MCP
- [ ] Add `app.rovo` metadata as soon as the Forge CLI accepts it (required for deployments after 5 Jan 2027)

## Competitive thesis

**Release Gatekeeper is not an AI score pasted on a dashboard. It is an evidence contract for release decisions.**

It can say “No-Go,” “projected Go with conditions,” and “needs investigation” without blurring the three into one green answer. The score is deterministic, the policy and collection configuration are versioned, missing evidence cannot pass, what-if is an explicitly conditional projection, and a human decision is rejected if the evidence changed after review.

| Judging criterion | What judges can verify in the demo |
|---|---|
| Technological implementation | One pure engine across Jira, Rovo and MCP; Forge-only architecture; Teamwork Graph and Confluence adapters; immutable, concurrent-safe cache; exact `BigInt`-DP Owen-Shapley, Tarjan SCC, leaky Noisy-OR `[L, U]` bounds, monotone Pareto recourse, RFC 9162 Merkle log + SLSA VSA certificates; 260 automated tests |
| Design | Evidence-first dashboard, sound `[R_min, R_max]` interval & Subjective Logic bar, explainable findings, interactive blast-radius map + semantic text view + graph intelligence, Fix-vs-Descope Pareto frontier, accessible states |
| Potential impact | Replaces stale meeting checklists with connected engineering evidence, quantifies exact minimum-effort Fix-vs-Descope paths to ship safely, and produces offline-verifiable audit proofs |
| Innovation | Exact Owen-Shapley attribution under caps/clamping, one-sided Subjective Logic epistemic bounds, Picard-closed release descoping, and RFC 9162 Merkle-verified decisions bound to SLSA VSA digests |
| Presentation | One reproducible synthetic workspace, 5-minute engineer → release-manager narrative, identical Rovo/MCP answers, and B-roll-friendly local preview |

## Devpost description (draft)

### Inspiration
Every release meeting asks the same question: *is this safe to ship?* The answer is scattered across Jira tickets, blocking links, pull requests, deployment pipelines, security scanners, service ownership and runbooks. Teams answer with meetings, spreadsheets and memory, while disconnected AI tools are confident in all the wrong ways: they invent arithmetic, hide missing integrations and let a projected fix look like verified readiness.

Atlassian already connects the evidence. We built the missing **release-decision contract**: deterministic scoring, explicit uncertainty, counterfactual planning and an audit entry bound to exactly what the human reviewed.

### What it does
**Blast-Radius Release Gatekeeper** assesses each Jira release (fix version) and returns:

- A **deterministic 0–100 risk score**, with risk level, confidence and evidence coverage.
- A **Go / Go with conditions / No-Go / Needs investigation** verdict.
- **Explainable findings**: what was found, why it matters, the affected work items, components, PRs or deployments, and the next step.
- A **remediation plan** ranked by the exact score reduction each fix produces, with a **path to Go**: the projected score and verdict after each step (for example, "steps 1–3 reach Go with conditions, steps 1–5 reach Go").
- A **what-if simulator**: tick any fixes, or ask Rovo "what if we fix PAY-231 and the CVE?". The same engine re-scores the release, with no LLM arithmetic.
- An interactive **blast-radius map**: the release at the centre, impacted components coloured by health, work items sized by their share of the risk, and open blockers reaching in from outside the release.
- A one-click **readiness brief**: a Markdown summary of the verdict, blockers, path to Go and next steps with owners, ready to paste into a Confluence page, a Jira comment or a pull request. The engine builds it from the assessment on screen, so it states exactly what the page states.
- An **issue-level view** showing how much each work item contributes to its release's risk, in a Jira issue panel.
- An **append-only Go/No-Go audit trail** with justification and an assessment snapshot.
- **Evidence-bound decisions:** if the score, verdict or evidence changes while a decision form is open, the server rejects the stale decision and the reviewer must confirm against the refreshed assessment.

It evaluates open blocking dependencies, unmerged pull requests, failed deployments and builds, vulnerabilities, component ownership and health, missing and stale runbooks, unfinished scope, and missing evidence.

**One engine, three ways in:**

1. **Jira**: a release dashboard and release detail page, plus an issue panel.
2. **Rovo**: the *Release Gatekeeper* agent and the `release-readiness-audit` skill answer "Is this release safe?", "Why is it blocked?", "What should we fix first?" and "What if we fix X?", and can record a decision.
3. **MCP**: the same seven tools (`analyze_release_blast_radius`, `get_release_readiness_report`, `simulate_release_fixes`, `check_runbook_freshness`, `record_release_decision`, …) from Claude Code or Cursor through the Atlassian MCP server.

The scores in all three are identical because they all call the same deterministic engine. The AI explains; it never invents a score.

### How we built it
- **Forge** (Node 22, TypeScript): `jira:projectPage`, `jira:issuePanel`, seven `action` modules, `rovo:agent`, `rovo:skill`, `rovo:mcp`, Forge KVS. It has no external backend, no egress and read-only scopes, and runs entirely on Atlassian.
- **Teamwork Graph API**: curated queries (`jiraWorkItemLinkedExternalPullRequests`, `jiraWorkItemLinkedExternalDeployments`) and persisted Cypher queries for vulnerabilities and builds, called as the user with granular `read:graph:*` scopes. It handles errors returned inside HTTP 200 responses, Relay pagination, partial results and 429 back-off.
- **Jira REST** for versions, enhanced JQL search, blocking links, components and permission checks. **Confluence CQL** for runbooks.
- A **pure scoring engine** with weights, severity multipliers, per-category caps, gates, de-duplication across sources, confidence and evidence coverage, counterfactual remediation impact, cumulative path-to-Go projections, what-if scenarios and finding-level deltas.
- **Production hardening**: policy- and collection-versioned caches cannot combine old scores and new verdicts; one invocation budget governs Jira pagination, Teamwork Graph lookups, Confluence searches and retries, degrading to partial evidence rather than a failed request. Immutable assessment candidates and a recency cursor prevent slower collections from overwriting fresher evidence, while unique part namespaces make retries safe.
- **React 19 Custom UI** with Atlassian design tokens (light and dark), accessible tabs, a hand-built SVG blast-radius map plus a complete semantic text view (no chart libraries), loading/empty/error states, stale-result protection, and a browser preview harness that runs the real engine. Automated axe-core checks cover WCAG 2.1 AA.
- **260 automated tests** cover scoring scenarios, brute-force Owen-Shapley proofs, one-sided evidential intervals, Tarjan SCC cycles & leaky Noisy-OR bounds, Pareto recourse & Picard descoping, RFC 8785/9162 Merkle & offline `node:crypto` verification, adapters, exhausted budgets, immutable-cache concurrency, storage failure modes, stale UI races, policy transitions, decision races, resolvers, 9 actions, security and accessibility, and run in CI. Manifest validation and bundling run offline with Atlassian's own tooling.

### Challenges
- **Missing data must never look safe.** Release tools usually pass a release when an integration is disconnected. We separated "nothing linked" from "couldn't check". Both lower confidence, and too little evidence forces *Needs investigation* even when the score is low.
- **Caps make remediation math tricky.** We compute each fix's impact by re-scoring without it, and re-score cumulatively for the path to Go. Fixing one of two capped blockers removes 18 points, but fixing both removes 40, not 36.
- **Forge time limits.** Teamwork Graph lookups and retries stop starting before the request would be stopped by the platform, and coverage says exactly what was not checked.
- **Teamwork Graph for new apps** requires curated or persisted queries (no raw Cypher), runs as the user only, and treats missing scopes as empty results. We designed the coverage model around those facts.
- **Trustworthy agents**: LLM inputs are validated, identity comes only from the platform, and decisions require explicit human wording.

### Accomplishments
- Identical, reproducible risk scores across Jira, Rovo and MCP. A test proves it.
- A live policy or evidence-source change cannot silently reuse an incompatible cached score.
- A slow, older collection cannot overwrite fresher release evidence; retrying split storage cannot damage an already committed assessment.
- Decisions cannot silently be bound to a different assessment from the one a release manager reviewed.
- Every finding answers what, why, where and what next.
- The blast-radius story is available as both an SVG map and an equivalent keyboard-readable entity/relationship view.
- A reproducible demo workspace that never mixes with live data, with one-click simulated remediation that shows the score falling for explainable reasons.
- What-if answers an LLM cannot fake: "fixing PAY-231 and the CVE takes v2.4.0 from 91 to 45, still No-Go because PLAT-88 blocks PAY-202".

### What's next
- Transitive dependency chains and cross-project releases.
- Component health from a supported service-catalog source.
- Automation: re-assess on deployment events and post the verdict to the release's Confluence page.

## Bonus write-ups

**Best Agents (Rovo):** `rovo:agent` *Release Gatekeeper*, with nine deterministic actions and the reusable `rovo:skill` `release-readiness-audit` (SKILL.md and reference files: scoring model, answer templates, tools). The agent never computes scores or plans by hand: it calls `simulate_release_fixes` for what-if arithmetic, `optimize_release_plan` for exact Pareto recourse and Picard-closed Fix-vs-Descope trade-offs, `verify_audit_trail` for RFC 9162 Merkle proofs and SLSA VSA certificates, and binds `record_release_decision` to the reviewed `expectedCertificateDigest`.

**Best app with Atlassian MCP:** The `rovo:mcp` module exposes all nine tools (`analyze_release_blast_radius`, `get_release_readiness_report`, `simulate_release_fixes`, `optimize_release_plan`, `verify_audit_trail`, `check_runbook_freshness`, `record_release_decision`, `list_releases`, `get_issue_release_risk`), including pull-based cryptographic audit witnessing (`verify_audit_trail`) without violating Forge's zero-egress requirement. These are the same handlers as Rovo and run with the caller's permissions (`asUser`, no `asApp` fallback). Setup for Claude Code and Cursor is in JUDGE_SETUP.md.

**Best Teamwork Graph integration:** The app consumes the Teamwork Graph API to discover pull requests, deployments, vulnerabilities and builds linked to every work item in a release. It uses curated queries plus persisted Cypher, granular scopes, error-in-200 handling, pagination, partial-result reporting, provenance on every evidence item, and an evidence-coverage model so graph gaps lower confidence instead of hiding risk.

---
name: release-readiness-audit
description: Audit whether a Jira release (fix version) is ready to deploy using Shipworthy's deterministic risk engine. Use when asked if a release is safe, why it is blocked, which work items or components carry the most risk, what to fix first, what would change if something were fixed, the fastest way to reach Go, what evidence is missing, whether runbooks are fresh, whether the decision record can be trusted, or to record a Go/No-Go decision.
allowed-tools: list_releases analyze_release_blast_radius get_release_readiness_report check_runbook_freshness record_release_decision get_issue_release_risk simulate_release_fixes optimize_release_plan verify_audit_trail
compatibility: Requires the Shipworthy Forge app installed in Jira. Runbook checks need the app connected to Confluence.
metadata:
  author: shipworthy
  version: "1.0.0"
---

# Release readiness audit

Use this skill to run a structured, evidence-based release readiness audit. All scores and verdicts come from the Shipworthy tools. Never calculate, estimate or adjust a score yourself.

## Workflow

1. **Identify the release.**
   - If the user names a release (for example `v2.4.0`) and project, use them.
   - If the project or release is unclear, call `list_releases` and ask the user to pick one.
   - Use `dataSource: "demo"` only when the user refers to the demo workspace (project `PAY`, "Payments Platform demo").
2. **Get the assessment.**
   - Default: `get_release_readiness_report` (reuses evidence collected in the last 15 minutes).
   - If the user asks for a fresh check, or asks about blast radius, affected components or issue ranking: `analyze_release_blast_radius`.
3. **Explain the verdict.** Follow [references/answer-templates.md](references/answer-templates.md).
4. **Dig deeper on request.**
   - Runbooks and operational readiness: `check_runbook_freshness` (optionally with `component`).
   - One work item: `get_issue_release_risk`.
   - What to fix to reach Go: use `pathToGo` and `remediationPlan[].projectedAfter` from the report. They give the projected score and verdict after each step.
   - "What if we fix X and Y?": call `simulate_release_fixes` with `fixes` set to finding ids (`blockers[].id`, `topRisks[].id`, `remediationPlan[].fixes`), work item keys, CVE ids or component names. Report `current` → `projected` exactly. Say that it is a projection with today's evidence, and mention any `unmatched` references.
   - Optimal effort vs steps, or "what can we descope to ship today?": call `optimize_release_plan` for exact Pareto-optimal recourse plans (CXp minimal) and Picard-closed Fix-vs-Descope trade-offs. Relay `preclusionReasons` if a target is unreachable due to missing evidence.
   - Audit verification, Merkle proofs or SLSA VSA compliance certificates: call `verify_audit_trail` and report the RFC 9162 Merkle root, C2SP checkpoint, certificate digest and verification status verbatim.
   - A summary to share in a Confluence page, a Jira comment or a pull request: return `shareableBrief` from `get_release_readiness_report` verbatim.
5. **Record a decision only when explicitly asked.** Confirm the exact decision (`GO` or `NO_GO`) and the user's justification, then call `record_release_decision`. Pass the reviewed report's `assessmentId` as `expectedAssessmentId` and `certificateDigest` as `expectedCertificateDigest` when available. A `CONFLICT` means the evidence changed; do not retry without a fresh report and another user review. If the result has `overridesRecommendation: true`, tell the user the override is flagged in the audit trail.

## Interpretation rules

- Missing, partial or not-configured evidence means **unverified**, never "passed". See [references/scoring-model.md](references/scoring-model.md). Sources marked `notCountedByPolicy` are optional under the team's policy: still unverified, but they do not lower confidence.
- A release can have a low score and still be **Needs investigation** when evidence is insufficient.
- Projections never replace an assessment. Recommend re-running `analyze_release_blast_radius` after real fixes.
- Results labelled `DEMO DATA` come from a synthetic workspace; say so.
- If a tool returns `ok: false`, relay the message and hint; do not answer from memory.

## Reference files

- [references/scoring-model.md](references/scoring-model.md) — how scores, gates, confidence and coverage work.
- [references/answer-templates.md](references/answer-templates.md) — answer formats for common questions.
- [references/tools.md](references/tools.md) — tool inputs and outputs.

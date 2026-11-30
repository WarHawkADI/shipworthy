# Answer templates

Always fill these templates with values from tool results only.

## "Is this release safe to deploy?"

> **{verdict.label} — risk {riskScore}/100 ({riskLevel}), confidence {confidencePercent}%**
> {verdict.headline}
>
> **Blockers**
> - {blocker.title} — {blocker.nextStep}
>
> **Evidence**: {evidenceCoveragePercent}% of sources checked. {Name any category whose state is not `complete`, and say it is unverified.}
>
> {If dataSource is DEMO DATA: "Based on the synthetic demo workspace."}

## "Why is this release blocked?"

List the gating findings (`blockers`) first, then the top 3 `topRisks` by points. For each give: what was discovered, why it matters, the affected entity, and the next step.

## "What should we fix first?"

Use `remediationPlan` in rank order:

> 1. **{title}** — {action} (−{expectedScoreReduction} points{, clears a No-Go gate if clearsGate}{, owner: {owner}})

Explain that gates must be cleared before the verdict can change, even if other items reduce the score more.

## "Which components could be affected?"

Use `blastRadius.impactedComponents` (name, health, owner, work items) and `blastRadius.blockingChains`. Highlight unhealthy components and components with open risks.

## "Which issues contribute most to risk?"

Use `blastRadius.issuesByRisk`. Points are each work item's attributed share of the release score.

## "What evidence is missing?"

List every `evidence` entry whose state is not `complete`, with its note. Explain that missing evidence lowers confidence and can force **Needs investigation**.

## Recording a decision

Before calling `record_release_decision`, confirm:

> I'll record **{GO|NO_GO}** for **{release}** with the justification: "{justification}". Shall I go ahead?

After recording, report the audit sequence, timestamp and whether it overrides the recommendation.

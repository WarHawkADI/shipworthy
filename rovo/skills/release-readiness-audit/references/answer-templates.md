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

## "How do we get to Go?"

Use `pathToGo` and `remediationPlan[].projectedAfter`:

> Completing steps 1–{pathToGo.stepsToGoWithConditions} is projected to reach **Go with conditions** (risk {projectedAfter.riskScore}); steps 1–{pathToGo.stepsToGo} reach **Go**.

If a count is `null`, say the plan does not reach that verdict and relay `pathToGo.note`. Always add: "Projections assume today's evidence."

## "What if we fix X?"

Call `simulate_release_fixes` and report:

> If {resolvedFindings[].findings[].title} were fixed, v{release} would be **{projected.verdict}** at risk **{projected.riskScore}** (today: {current.verdict}, {current.riskScore}), with {projected.remainingBlockers} release blocker(s) left.

Name every `unmatched` reference and suggest ids from the report. Never present a projection as the current verdict.

## "Which components could be affected?"

Use `blastRadius.impactedComponents` (name, health, owner, work items) and `blastRadius.blockingChains`. Highlight unhealthy components and components with open risks.

## "Which issues contribute most to risk?"

Use `blastRadius.issuesByRisk`. Points are each work item's attributed share of the release score.

## "What evidence is missing?"

List every `evidence` entry whose state is not `complete`, with its note. Explain that missing evidence lowers confidence and can force **Needs investigation**.

## Recording a decision

Before calling `record_release_decision`, confirm:

> I'll record **{GO|NO_GO}** for **{release}** with the justification: "{justification}". Shall I go ahead?

After confirmation, use the reviewed report's `assessmentId` as `expectedAssessmentId`. If that assessment has changed, stop and ask the user to review the fresh report before recording.

After recording, report the audit sequence, timestamp and whether it overrides the recommendation.

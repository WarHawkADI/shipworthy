# Architecture

Release Gatekeeper is a single Forge app. Every interface — the Jira project page, the Jira issue panel, the Rovo agent and the MCP tools — calls the same service and the same deterministic engine, so they always agree.

```mermaid
flowchart LR
  subgraph Interfaces
    UI[Jira project page<br/>Custom UI]
    PANEL[Jira issue panel<br/>Custom UI]
    ROVO[Rovo agent + skill]
    MCP[MCP clients<br/>Claude Code / Cursor]
  end
  UI -- invoke --> RES[Resolver handlers]
  PANEL -- invoke --> RES
  ROVO -- action --> ACT[Action handlers]
  MCP -- rovo:mcp tool --> ACT
  RES --> SVC[GatekeeperService]
  ACT --> SVC
  SVC --> ENG[Deterministic engine<br/>src/core]
  SVC --> STORE[(Forge KVS<br/>cache · audit · settings)]
  SVC --> PROV{Context provider}
  PROV --> DEMO[Demo provider<br/>synthetic, labelled]
  PROV --> LIVE[Live provider<br/>as the user]
  LIVE --> JIRA[Jira REST]
  LIVE --> TWG[Teamwork Graph API]
  LIVE --> CONF[Confluence CQL]
```

## Layers

| Layer | Path | Responsibility |
|---|---|---|
| Models | `src/models` | Data contracts shared by backend and UI (type-only imports in the UI) |
| Engine | `src/core` | Pure, deterministic functions: normalise → findings → score → confidence → readiness → recommendations → delta. No I/O, no randomness, no clock reads (time is passed in) |
| Integrations | `src/integrations` | Context providers. `demo/` (synthetic), `jira/` + `teamwork-graph/` + `confluence/` (live). All live calls go through `ProductFetcher`, backed by `api.asUser()` |
| Storage | `src/storage` | `KeyValueStore` abstraction with a Forge KVS implementation and an in-memory one (tests, preview). Repositories for assessments, decisions, demo state, settings |
| Service | `src/service` | `GatekeeperService`: the only orchestration layer. Caching, permissions, decisions, demo remediation, settings |
| Security | `src/security` | Input validation for UI and LLM inputs, error mapping, access control |
| Entry points | `src/resolvers`, `src/actions`, `src/index.ts` | Thin adapters from Forge resolver/action payloads to the service |
| UI | `static/gatekeeper` | React 19 Custom UI (Vite). One bundle serves the project page and the issue panel |

## Assessment pipeline

1. **Collect** — the provider returns a `ReleaseContext`: issues, dependencies, pull requests, builds, deployments, vulnerabilities, components, documents, plus a per-category **coverage** record (`complete`, `empty`, `partial`, `unavailable`, `not_configured`, `error`) and provenance on every item.
2. **Normalise** — canonical keys, de-duplication across sources (worst severity wins, issue links merged), deterministic ordering.
3. **Derive findings** — ten rule families produce findings with *what was found*, *why it matters*, *affected entities*, *next step*, related issues, owner and provenance. Missing or unlinked evidence produces evidence-gap findings.
4. **Score** — `points = weight × severity multiplier`, capped per category, clamped to 100; contributions are scaled so they add up to the score.
5. **Confidence & coverage** — coverage is "could we look?"; confidence is "how much verified evidence, how fresh" (empty results get reduced credit; ageing evidence is discounted).
6. **Readiness** — gates → No-Go; insufficient evidence → Needs investigation (even with a low score); otherwise Go with conditions / Go.
7. **Recommendations** — exact counterfactual score reduction per fix (re-scored without the finding, so caps are honoured), gates first.
8. **Path to Go** — each plan step is annotated with the projected score and verdict once it and all earlier steps are done (`src/core/what-if.ts`). The same pure function answers arbitrary what-if questions. The UI runs it in the browser on the assessment on screen, so a what-if never collects or saves anything. `simulate_release_fixes` runs it on the server for Rovo and MCP. Steps beyond the stored projections are computed on demand, so the path to Go is always complete. Evidence coverage stays as today, so evidence gaps still block a Go.
9. **Delta** — compares with the previous assessment finding by finding.

Every invocation has a time budget below the Forge limit: 20 s for UI resolvers and 45 s for Rovo/MCP actions. Teamwork Graph lookups run in work-item priority order and stop starting when the budget is nearly used. Retries never sleep past it. Skipped lookups appear as *partial* or *unavailable* coverage instead of a failed request.

The readiness brief (`src/core/brief.ts`) is another pure view of the same assessment. The UI builds it in the browser and writes it to the clipboard; the Custom UI iframe allows `clipboard-write`. When the clipboard is blocked, the brief is shown, selected, for manual copying. Text the engine did not write (work item, pull request and runbook titles, names, justifications) is escaped and kept on one line, so a pasted brief cannot gain disguised links, images, HTML or headings from third-party data. Valid web addresses become autolinks, so the visible text is always the link target, with nothing escaped inside it. The latest decision is described against the assessment it was made on, and the footer names the policy that produced the verdict. `get_release_readiness_report` returns the same brief as `shareableBrief` for the assessment that action used, which can be newer than the one open in Jira.

The result is cached per viewer for live data (permission-filtered evidence is never shared between users) and shared for the synthetic demo.

Forge KVS caps one value at 240 KiB, so large assessments are stored in steps (`src/storage/assessments.ts`):

1. Evidence lists are shortened.
2. If that is not enough, the details of findings below the top 40, the remediation plan and the change log are shortened.
3. If the assessment still does not fit, its findings are split across part values, keyed by assessment ID, that are written before the record that references them.

Every finding with its contribution and related work items, plus the score, the verdict and the full list of assessed work items (`scopeIssueKeys`), is always kept. Issue-level views can therefore tell "contributes no risk" apart from "was not part of the assessed evidence".

## Trust boundaries

* **Browser → resolvers**: payloads validated (`src/security/validation.ts`); project and issue keys come from the Forge context when the module provides them.
* **LLM → actions**: every input is validated; identity comes from the Forge invocation context, never from inputs; decisions require an explicit decision value and a human justification; actions never compute scores themselves.
* **External data → UI**: URLs from external systems are allowed only if `http(s)`; text is truncated; no HTML rendering.
* **App → Atlassian APIs**: read-only scopes; all product reads `asUser()`; no egress, no remotes.

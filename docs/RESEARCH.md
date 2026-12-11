# Research log

All findings below were verified against official Atlassian documentation, the published `@forge/*` npm packages and the Codegeist 2026 rules. Initial research: **30 November 2026**. Competition scope, deadline and prize tracks were revalidated on **2 December 2026** against Atlassian's [official Codegeist announcement](https://community.developer.atlassian.com/t/heads-up-developers-codegeist-2026-is-officially-open/103506). Where something could not be verified it is marked **UNVERIFIED** and the implementation does not depend on it.

## Codegeist 2026 (competition)

Source: https://codegeist2026.devpost.com/ and https://codegeist2026.devpost.com/rules

| Item | Finding |
|---|---|
| Name | Codegeist 2026: *Build with context. Ship with confidence.* (Atlassian / Devpost) |
| Submission deadline | **22 Dec 2026, 12:00 PM Pacific** (23 Dec 2026, 01:30 IST) |
| Judging | 5 Jan – 3 Feb 2027; winners around 15 Feb 2027 |
| Platform requirement | Must run on Atlassian **Forge** and integrate with at least one Atlassian app/capability (Jira, Confluence, JSM, Bitbucket, Teamwork Graph, Rovo) |
| Installation | Must be installable by judges **via an installation link** (Forge distribution → *Sharing*) and work as shown in the video |
| Video | Public **YouTube**, under 5 minutes |
| Categories | Apps for Software Teams (this project), Apps for Business Teams, Apps for Specialized Industries |
| Prizes | 1st $15k, 2nd $8k, 3rd $5k per category; bonus $1,500 each (×6) for: Best Agents (Rovo), Best app with Atlassian MCP (`rovo:mcp`), Best Teamwork Graph integration, Best Marketplace app. One grand + one bonus prize per submission |
| Judging criteria | Technological implementation, Design, Potential impact, Innovation, Presentation — equally weighted (20% each) |
| Judge sites | Devpost confirmed judges' sites have Rovo, the Teamwork Graph API and Forge LLMs available |
| Developer site | Free *Cloud developer* sites do **not** include Rovo; use `forge site provision` (90-day demo site with Rovo Enterprise) |

## Forge platform (verified from `@forge/manifest@13.9.1` schema and docs)

* Modules used and validated offline: `jira:projectPage`, `jira:issuePanel`, `action`, `rovo:agent`, `rovo:skill`, `rovo:mcp`, `function`.
* `rovo:mcp` (Preview): `key`, `name` (≤30 chars), `tools` (action keys, ≤50). One per app. External exposure is **disabled by default**; a site/org admin enables tools per installation in *Atlassian Administration → Apps → Sites → (site) → Connected apps → (app) → Tools*. Endpoint: `https://mcp.atlassian.com/forge/<appId>` with OAuth 2.1 (authorization code + PKCE, dynamic client registration). https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/
* `rovo:agent`: `key`, `name` (≤30), `description`, `prompt` (inline or `resource:` file), `conversationStarters` (≤85 chars each), `actions`, `skills`, `followUpPrompt`, `icon`.
* `action`: `function`, `actionVerb` (`GET|CREATE|UPDATE|DELETE|TRIGGER`), `description` (≤255), up to 10 `inputs` (`string|integer|number|boolean`). Handler receives `(payload, context)`; Rovo adds `payload.context` (`cloudId`, `jira.projectKey`, ...). Results may be a string or JSON (≤5 MB).
* `rovo:skill` (Preview): `source.dir` containing `SKILL.md` (Agent Skills format; `name` ≤55 chars, must equal the directory name), optional `dependencies.tools`.
* **`app.rovo` metadata** (`tag`, `description`, `keywords`) is documented as required for apps with `rovo:skill`/`rovo:mcp` from **5 Jan 2027** (changelog CHANGE-3601), but the schema in the current CLI (`@forge/manifest` 13.9.1 and 13.10.0-next.3) still rejects it (`app should NOT have additional property 'rovo'`). See KNOWN_LIMITATIONS.
* `app.compatibility`: Jira required + Confluence optional is the documented way for a Jira app to call Confluence APIs. Multiple-app apps can only be listed on Marketplace as **paid** apps.
* Runtime: `nodejs22.x` / `nodejs24.x`; `arm64` supported. Forge CLI 16.0.0 requires Node `^22.23.4 || ^24.22.1 || >=26.12.1`.
* Custom UI CSP: inline styles need `permissions.content.styles: ['unsafe-inline']`.

## Teamwork Graph (query side)

Sources: https://developer.atlassian.com/platform/teamwork-graph/ (call-the-teamwork-graph-api, curated-queries, persisted-cypher-queries, scopes, object-types)

* Status **Preview**, available to all Forge apps. An app can *either* call the API *or* provide a connector, not both.
* Backend call: `api.asUser().requestTeamworkGraph(query, variables)` (`@forge/api` ≥ 8). **User context only** — there is no `asApp()` variant. Endpoint `/gateway/api/graphql/twg`; `@forge/api` sets `X-Query-Context` automatically.
* Raw `cypherQuery` is **unavailable to new apps**. Use:
  * **Curated queries** (no registration): `jiraWorkItemLinkedExternalPullRequests(id)`, `jiraWorkItemLinkedExternalDeployments(id)` … page size ≤ 25, Relay pagination (`hasNextPage`, `endCursor`).
  * **Persisted Cypher** (`customQuery(queryKey, queryParams)`), registered once by an app contributor (TWG Labs or `POST /gateway/api/twg/cypher-queries`).
* Errors come back inside **HTTP 200** (`data.customQuery = null`, `errors[].extensions.code`: `QUERY_NOT_FOUND`, `FEATURE_UNAVAILABLE`, `NOT_OWNER`, …). 429 is a whole-request error.
* Scopes are per object type: `read:graph:<object>:<product>`. **A missing scope returns empty results, not an error.** Admins can switch individual graph scopes off.
* Documented relationships used: `jira_work_item_links_external_vulnerability`, `jira_work_item_links_external_build`. Object fields used are only those on the object-type reference pages (`ExternalPullRequest`, `ExternalDeployment`, `ExternalVulnerability`, `ExternalBuild`).
* ARI format for work items: `ari:cloud:jira:{cloudId}:issue/{issueId}`.
* `@forge/teamwork-graph` and `graph:connector` are **ingestion** (connector) APIs, not query APIs.
* **No component health**: `CompassComponent` exposes `ownerId` and `state`, scorecards expose thresholds — no per-component score. Compass itself is being phased out ("moving to DX").

## Jira and Confluence REST (verified against official OpenAPI specs)

* `POST /rest/api/3/search/jql` (enhanced search, `nextPageToken`/`isLast` pagination; old `/search` is being removed).
* `GET /rest/api/3/project/{key}/version` (paged, `status`, `orderBy`), `GET /rest/api/3/version/{id}`.
* `GET /rest/api/3/project/{key}/components?componentSource=auto` (returns Compass-backed components for projects opted in).
* `GET /rest/api/3/mypermissions` (permission checks as the user), `GET /rest/api/3/myself`.
* Jira Software DevOps APIs (`/rest/devinfo`, `/rest/deployments`, `/rest/builds`, `/rest/security`) are provider write APIs with get-by-provider-key only — **no list-by-issue read**, so they are not usable for discovery. `/rest/dev-status` is **internal/unsupported** and is not used.
* Confluence: `GET /wiki/rest/api/search?cql=` (scope `search:confluence`); `lastModified` returned per result.

## Research-grounded formal engine (added 10 December 2026)

Every formal extension implemented in `src/core/` is grounded in peer-reviewed papers and published standards verified against Crossref, arXiv, RFC Editor, IETF, CISA and FIRST:

| Module | Implemented method | Verified research & standards basis |
|---|---|---|
| `src/core/transparency.ts` & `src/utils/sha256.ts` & `scripts/verify-certificate.mjs` | Portable FIPS 180-4 SHA-256, RFC 8785 JCS canonicalization, in-toto Statement v1 / SLSA VSA readiness certificates, hash-chained RFC 9162 Merkle transparency tree (inclusion + consistency proofs), C2SP checkpoints, pull-based MCP witnessing, and independent `node:crypto` offline verifier | RFC 9162 (CT v2.0), RFC 8785 (JCS), RFC 9943 (IETF SCITT, 2026), in-toto Statement v1, SLSA v1.2 VSA, C2SP tlog-checkpoint v1.1.0, Crosby & Wallach (USENIX Security 2009), Haber & Stornetta (1991) |
| `src/core/evidential.ts` | Sound monotone risk interval `[R_min, R_max]`, one-sided Subjective Logic binomial opinion `(b, d, u)` (immune to Dempster floor erosion), interval dominance, freshness decay into uncertainty, and per-source epistemic ceiling attribution | Jøsang (2016, *Subjective Logic*), Ismail & Jøsang (2002), Denœux (2019, *IJAR* 109), Bloomfield & Rushby (2024, *Assurance 2.0*), Herd et al. (SAFECOMP 2024), FIRST CVSS v4.0, CISA SSVC & BOD 26-04 (2026) |
| `src/core/shapley.ts` | Multiplicity-compressed exact `BigInt` DP Owen-Shapley attribution (categories as a priori unions; exact efficiency, symmetry, null-player and quotient axioms) + exact/seeded work-item Shapley attribution | Shapley (1953), Owen (1977), Aziz (2013, *ORL*), Yamazaki & Matsui (2025, arXiv:2511.22208), Balog et al. (2017, *EJOR*), Mitchell et al. (2022, *JMLR*) |
| `src/core/graph.ts` & `src/integrations/jira/live-provider.ts` | Up to 3-hop Jira dependency traversal, iterative Tarjan SCC circular-blocking detection & DAG condensation, MacCormack/Baldwin propagation cost, leaky Noisy-OR topological upper bound + log-free max-product Dijkstra lower bound `[L, U]`, structural chokepoints, Hassan change dispersion entropy + Gini-Simpson, Avelino release bus factor, and Cataldo-Herbsleb cross-team diagnostic flags | Tarjan (1972), MacCormack et al. (2006), Baldwin et al. (2014), Kempe–Kleinberg–Tardos (2003), Chen et al. (2010 MIA), Fortuin–Kasteleyn–Ginibre (1971), Lengauer & Tarjan (1979), Hassan (ICSE 2009), Abreu et al. (ICSE-SEIP 2025), Avelino et al. (ICPC 2016), Piccolo et al. (ASONAM 2024), Cataldo & Herbsleb (TSE 2013), Mauerer et al. (TSE 2022 — kept diagnostic-only) |
| `src/core/recourse.ts` | Exact monotone Pareto DP for minimum `(steps, effort)` plans with `O(10)` CXp irredundancy verification, formal preclusion certificates, and Picard dependency-closed Fix-vs-Descope release scope optimizer | Ustun et al. (ACM FAT* 2019), Karimi et al. (ACM FAccT 2021; CSUR 2022), Kothari et al. (ICLR 2024 Spotlight), Ignatiev & Marques-Silva (2021–2026 CXp duality), Picard (1976), Domínguez-Ríos et al. (JSS 2019 / arXiv 2024) |

## Rate limits

* Jira REST: points-based quotas; HTTP 429 with `Retry-After`.
* GraphQL gateway: 429 for the whole request with `Retry-After`. No numeric TWG query limit is documented (**UNVERIFIED**).
* Implementation: retries 429 (and 503 for REST) with exponential backoff honouring `Retry-After`; never retries other 5xx for GraphQL, as Atlassian recommends.

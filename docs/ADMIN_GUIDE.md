# Admin configuration guide

## Scopes requested (all read-only)

| Scope | Used for |
|---|---|
| `read:jira-work` | Versions, JQL search, issue links, components, permission checks |
| `read:jira-user` | Current user's display name for the audit trail |
| `search:confluence` | Runbook discovery with CQL (only if Confluence is connected) |
| `read:graph:issue:jira`, `read:graph:pull-request:external`, `read:graph:deployment:external`, `read:graph:vulnerability:external`, `read:graph:build:external` | Teamwork Graph development signals for release work items |
| `storage:app` | Cached assessments, decision audit trail, settings (Forge-hosted storage) |

The app has no egress, no remote backends and no write scopes. All product data is read with the invoking user's permissions.

Admins can switch individual Teamwork Graph scopes off (**Connected apps → Shipworthy → Permissions**). A disabled graph scope returns empty results. Shipworthy then reports that evidence as unverified, never as safe.

## Policy settings

Jira administrators can edit settings on **Shipworthy → How scoring works → Policy settings**.

| Setting | Default | Effect |
|---|---|---|
| Confluence runbook label | `runbook` | Pages with this label are treated as runbooks. A runbook covers a component when its title or excerpt mentions the component name |
| Permission required to record decisions | Edit work items | Or *Administer projects* for stricter release governance |
| Go-with-conditions threshold | 20 | Scores at or above this need sign-off |
| No-Go threshold | 60 | Scores at or above this are No-Go |
| Runbook freshness | 90 days | Older runbooks are stale |
| Minimum evidence coverage for Go | 60% | Below this the verdict is *Needs investigation* |
| Minimum confidence for Go | 60% | Below this the verdict is *Needs investigation* |
| Optional evidence sources | None | Sources your team does not connect to Jira. See below |

### Optional evidence sources

Shipworthy treats missing evidence as unverified, so a site without connected development tools cannot reach Go: with nothing linked for pull requests, builds, deployments and vulnerabilities, confidence stays below 60% however clean the release is. If your team does not use one of those sources, tick it under **Optional evidence sources**.

* When an optional source is *not configured* or has *nothing linked*, it no longer lowers coverage or confidence and raises no evidence-gap finding.
* Anything an optional source does report still counts. A critical vulnerability still forces No-Go.
* Errors, timeouts and partial results still lower confidence, so a source that fails never looks safe.
* Work items and dependencies are always required.
* The choice is part of the policy version. Optional sources are labelled on the Evidence tab and in the brief, and the agent says the area is unverified but not required.

Each distinct set of settings gets its own policy version (`2026.11-default+custom.<digest>`, derived from the values), recorded with new assessments, so earlier results stay reproducible. Saving values equal to the defaults keeps the default version. A cached assessment can be reused only when its policy version matches; otherwise Shipworthy recollects and scores with the new settings. Old-policy summaries are omitted from the dashboard and old-policy trend points are excluded, so a page can never mix a score from one policy with a verdict or projection from another.

Threshold changes are validated as a pair. The Go-with-conditions threshold must remain below No-Go even when an administrator changes only one field.

## Enable MCP tools

**Atlassian Administration → Apps → Sites → *site* → Connected apps → Shipworthy → Tools.** Exposure is off by default and is set per installation.

## Optional: Teamwork Graph vulnerabilities and builds

Teamwork Graph has no curated query for these, so they use persisted Cypher queries owned by the app.

1. As an app contributor, run `npm run twg:queries` to print the queries and register them in TWG Labs (https://teamwork-graph.atlassian.com/query-builder). Alternatively, run `npm run twg:register` with `ATLASSIAN_SITE`, `ATLASSIAN_EMAIL`, `ATLASSIAN_API_TOKEN` and `FORGE_APP_ID` set.
2. Store the returned query keys:
   ```bash
   forge variables set --environment production TWG_QUERY_KEY_VULNERABILITIES <queryKey>
   forge variables set --environment production TWG_QUERY_KEY_BUILDS <queryKey>
   forge deploy --environment production
   ```
3. Until this is done, these categories show as *Not configured* and lower confidence.

Optional tuning variables: `TWG_MAX_ISSUES` (default 30 work items queried per release) and `MAX_RELEASE_ISSUES` (default 300).

## Optional: seed a live sandbox project

To try the live data path without real release data, `npm run seed:sandbox` creates a small sandbox in a company-managed Jira project you administer: two versions, two components, work items, two open "Blocks" links, and (with `SEED_CONFLUENCE_SPACE_KEY`) a labelled runbook page. It prints a dry-run plan unless you pass `--apply`. It never deletes data, and a second `--apply` run creates no duplicate work items.

The simplest way to provide credentials, and the one that works in PowerShell and cmd as well as bash, is to copy `.env.example` to `.env` (git-ignored), fill in `ATLASSIAN_SITE`, `ATLASSIAN_EMAIL`, `ATLASSIAN_API_TOKEN`, `SEED_PROJECT_KEY` and optionally `SEED_CONFLUENCE_SPACE_KEY`, then run `npm run seed:sandbox` (dry run) and `npm run seed:sandbox -- --apply`. In bash you can also pass them inline:

```bash
ATLASSIAN_SITE=acme.atlassian.net ATLASSIAN_EMAIL=you@acme.com ATLASSIAN_API_TOKEN=<token> \
SEED_PROJECT_KEY=SBX SEED_CONFLUENCE_SPACE_KEY=OPS npm run seed:sandbox -- --apply
```

Then assess both versions with *Live data* selected:

* **v3.0.0 sandbox** is No-Go: its two open blockers trigger the gate. Move one blocker to Done in Jira and click **Re-assess** to see the score fall for a stated reason.
* **v3.1.0 sandbox** has all its work done. Without connected development tools it is *Needs investigation*: nothing is linked for pull requests or deployments, and vulnerabilities and builds are not configured. Mark those sources as optional (above) and it is Go.

Pull requests, deployments and vulnerabilities come from connected tools through Teamwork Graph, so the script cannot seed them. Both outcomes were verified by running the live adapters and the engine against Jira responses shaped like the seeded data. The script itself has not yet been run against a live site.

## Data handling

| Data | Where | Retention |
|---|---|---|
| Live assessments (evidence snapshot) | Forge KVS, per user | 30 days (TTL) |
| Assessment history summaries | Forge KVS | Last 20 per release and user |
| Decisions | Forge KVS | Kept until uninstall (audit trail). Aggregate assessment snapshot, no work item titles |
| Demo workspace state | Forge KVS | Until reset |

/**
 * Teamwork Graph queries used by the live adapter.
 *
 * - Pull requests and deployments use documented *curated* fields, which need
 *   no registration: jiraWorkItemLinkedExternalPullRequests / ...Deployments.
 * - Vulnerabilities and builds have no curated field, so they use *persisted*
 *   Cypher queries that an app contributor registers once (see
 *   scripts/register-twg-queries.mjs) and configures via environment variables.
 *
 * Only fields documented on the object-type reference pages are selected:
 * https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/
 */

export const PULL_REQUESTS_QUERY = `query releaseGatekeeper_issuePullRequests($id: ID!, $after: String) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25, after: $after) {
    edges {
      node {
        __typename
        ... on ExternalPullRequest {
          id
          displayId
          title
          status
          url
          lastUpdatedAt
          provider { name }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const DEPLOYMENTS_QUERY = `query releaseGatekeeper_issueDeployments($id: ID!, $after: String) {
  jiraWorkItemLinkedExternalDeployments(id: $id, first: 25, after: $after) {
    edges {
      node {
        __typename
        ... on ExternalDeployment {
          id
          displayName
          state
          url
          lastUpdatedAt
          environment { displayName type }
          pipeline { displayName }
          provider { name }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const VULNERABILITY_FIELDS = `... on ExternalVulnerability {
                  id
                  displayName
                  externalId
                  status
                  type
                  url
                  introducedAt
                  lastUpdatedAt
                  provider { name }
                }`;

const BUILD_FIELDS = `... on ExternalBuild {
                  id
                  displayName
                  state
                  url
                  lastUpdatedAt
                  pipelineId
                  buildNumber
                  provider { name }
                }`;

/**
 * One query document per object type, so a schema problem with one type can
 * only affect that evidence category.
 */
function persistedQuery(operation: string, fragment: string): string {
  return `query ${operation}($queryKey: String!, $queryParams: CypherRequestParams, $after: String) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25, after: $after) {
    edges {
      node {
        columns {
          key
          value {
            __typename
            ... on CypherQueryResultNode {
              id
              data {
                __typename
                ${fragment}
              }
            }
          }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;
}

export const PERSISTED_VULNERABILITIES_QUERY = persistedQuery('releaseGatekeeper_issueVulnerabilities', VULNERABILITY_FIELDS);
export const PERSISTED_BUILDS_QUERY = persistedQuery('releaseGatekeeper_issueBuilds', BUILD_FIELDS);

/** Cypher registered as persisted queries (one-time, by an app contributor). */
export const PERSISTED_CYPHER = {
  vulnerabilities: {
    envVar: 'TWG_QUERY_KEY_VULNERABILITIES',
    name: 'release-gatekeeper-issue-vulnerabilities',
    column: 'vuln',
    cypher:
      'MATCH (item:JiraWorkItem {ari: $issueAri})-[:jira_work_item_links_external_vulnerability]->(vuln:ExternalVulnerability) RETURN vuln',
    paramsSchema: [{ name: 'issueAri', type: 'ARI', required: true }],
  },
  builds: {
    envVar: 'TWG_QUERY_KEY_BUILDS',
    name: 'release-gatekeeper-issue-builds',
    column: 'build',
    cypher: 'MATCH (item:JiraWorkItem {ari: $issueAri})-[:jira_work_item_links_external_build]->(build:ExternalBuild) RETURN build',
    paramsSchema: [{ name: 'issueAri', type: 'ARI', required: true }],
  },
} as const;

/** Documented ARI format for Jira work items: ari:cloud:jira:{siteId}:issue/{issueId}. */
export function issueAri(cloudId: string, issueId: string): string {
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}

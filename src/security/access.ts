import type { JiraClient } from '../integrations/jira/jira-client';
import type { DecisionPermission } from '../service/contracts';
import type { AccessControl } from '../service/gatekeeper-service';

/**
 * Permission checks evaluated by Jira for the *current user* (the client is
 * backed by api.asUser()), so the app never grants more than Jira would.
 */
export class JiraAccessControl implements AccessControl {
  private viewerName?: Promise<string | undefined>;

  constructor(private readonly jira: JiraClient) {}

  async canRecordDecision(projectKey: string, permission: DecisionPermission): Promise<boolean> {
    const result = await this.jira.myPermissions(projectKey, ['BROWSE_PROJECTS', permission]);
    return result.BROWSE_PROJECTS === true && result[permission] === true;
  }

  async isSiteAdmin(): Promise<boolean> {
    const result = await this.jira.myPermissions(undefined, ['ADMINISTER']);
    return result.ADMINISTER === true;
  }

  resolveViewerName(): Promise<string | undefined> {
    if (!this.viewerName) {
      this.viewerName = this.jira
        .myself()
        .then((me) => me.displayName)
        .catch(() => undefined);
    }
    return this.viewerName;
  }
}

/** Used by the local preview and tests: everything is permitted for the synthetic demo user. */
export class StaticAccessControl implements AccessControl {
  constructor(
    private readonly options: { canRecord?: boolean; admin?: boolean; name?: string } = {},
  ) {}

  async canRecordDecision(): Promise<boolean> {
    return this.options.canRecord ?? true;
  }

  async isSiteAdmin(): Promise<boolean> {
    return this.options.admin ?? true;
  }

  async resolveViewerName(): Promise<string | undefined> {
    return this.options.name ?? 'Demo user';
  }
}

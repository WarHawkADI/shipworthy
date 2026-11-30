import type { PolicyOverrides } from '../core/policy';
import type { DecisionPermission } from '../service/contracts';
import { buildKey, type KeyValueStore } from './kv';

export interface AppSettings {
  policy?: PolicyOverrides;
  /** Confluence label used to discover runbooks. */
  runbookLabel: string;
  /** Jira project permission required to record Go/No-Go decisions on live releases. */
  decisionPermission: DecisionPermission;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_SETTINGS: AppSettings = { runbookLabel: 'runbook', decisionPermission: 'EDIT_ISSUES' };

export class SettingsRepository {
  private readonly key = buildKey('settings', 'app');

  constructor(private readonly store: KeyValueStore) {}

  async get(): Promise<AppSettings> {
    const stored = await this.store.get<Partial<AppSettings>>(this.key);
    return { ...DEFAULT_SETTINGS, ...stored };
  }

  async save(settings: AppSettings): Promise<AppSettings> {
    await this.store.set(this.key, settings);
    return settings;
  }
}

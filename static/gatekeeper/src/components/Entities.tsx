import { createContext, useContext } from 'react';
import type { AffectedEntity } from '../types';
import { BoxIcon, BookIcon, BugIcon, ExternalIcon, GaugeIcon, IssueIcon, PullRequestIcon, RocketIcon, WrenchIcon } from './Icons';

export interface EntityNavigator {
  /** Open a Jira work item (in demo mode this opens the in-app issue view). */
  openIssue: (issueKey: string) => void;
  /** Open an external URL (pull request, deployment, Confluence page...). */
  openUrl: (url: string) => void;
}

export const EntityNavigatorContext = createContext<EntityNavigator>({
  openIssue: () => undefined,
  openUrl: () => undefined,
});

export const useEntityNavigator = (): EntityNavigator => useContext(EntityNavigatorContext);

const ICONS: Record<AffectedEntity['type'], React.JSX.Element> = {
  issue: <IssueIcon size={12} />,
  'pull-request': <PullRequestIcon size={12} />,
  deployment: <RocketIcon size={12} />,
  build: <WrenchIcon size={12} />,
  vulnerability: <BugIcon size={12} />,
  component: <BoxIcon size={12} />,
  document: <BookIcon size={12} />,
  release: <GaugeIcon size={12} />,
  evidence: <GaugeIcon size={12} />,
};

export function EntityChip({ entity }: { entity: AffectedEntity }) {
  const nav = useEntityNavigator();
  const label = entity.type === 'issue' || entity.type === 'vulnerability' ? entity.key : entity.label || entity.key;
  const title = entity.type === 'issue' ? `${entity.key}: ${entity.label}${entity.status ? ` (${entity.status})` : ''}` : `${entity.label}${entity.status ? ` (${entity.status})` : ''}`;
  if (entity.type === 'issue') {
    return (
      <button type="button" className="rg-chip" title={title} onClick={() => nav.openIssue(entity.key)}>
        {ICONS.issue}
        <span className="rg-chip__text">{label}</span>
      </button>
    );
  }
  if (entity.url) {
    const url = entity.url;
    return (
      <button type="button" className="rg-chip" title={title} onClick={() => nav.openUrl(url)}>
        {ICONS[entity.type]}
        <span className="rg-chip__text">{label}</span>
        <ExternalIcon size={10} />
      </button>
    );
  }
  return (
    <span className="rg-chip" title={title}>
      {ICONS[entity.type]}
      <span className="rg-chip__text">{label}</span>
    </span>
  );
}

export function IssueLink({ issueKey, children }: { issueKey: string; children?: React.ReactNode }) {
  const nav = useEntityNavigator();
  return (
    <button type="button" className="rg-link" onClick={() => nav.openIssue(issueKey)}>
      {children ?? issueKey}
    </button>
  );
}

export function ExternalLink({ url, children }: { url?: string; children: React.ReactNode }) {
  const nav = useEntityNavigator();
  if (!url) return <>{children}</>;
  return (
    <button type="button" className="rg-link" onClick={() => nav.openUrl(url)}>
      {children}
    </button>
  );
}

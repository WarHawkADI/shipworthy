import { describe, expect, it } from 'vitest';
import { classifyLink, extractDependencies, toIssueEvidence, toReleaseSummary } from '../../src/integrations/jira/mappers';
import type { JiraIssue, JiraIssueLink } from '../../src/integrations/jira/jira-client';
import { prov } from '../fixtures/context';

const blocksType = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
const dependsType = { name: 'Dependency', inward: 'is depended on by', outward: 'depends on' };
const other = (key: string, status = 'In Progress', category = 'indeterminate') => ({
  key,
  fields: { summary: `Other ${key}`, status: { name: status, statusCategory: { key: category } } },
});

describe('Jira issue link classification', () => {
  it('treats an inward "Blocks" link as "this issue is blocked by"', () => {
    const link: JiraIssueLink = { type: blocksType, inwardIssue: other('OPS-1') };
    expect(classifyLink(link)).toMatchObject({ kind: 'blocks', other: { key: 'OPS-1' } });
  });

  it('ignores outward "Blocks" links: the release issue blocks something else', () => {
    expect(classifyLink({ type: blocksType, outwardIssue: other('LATER-1') })).toBeUndefined();
  });

  it('treats an outward "depends on" link as a dependency of this issue', () => {
    expect(classifyLink({ type: dependsType, outwardIssue: other('LIB-2') })).toMatchObject({ kind: 'depends-on', other: { key: 'LIB-2' } });
    expect(classifyLink({ type: dependsType, inwardIssue: other('APP-3') })).toBeUndefined();
  });

  it('ignores unrelated link types', () => {
    expect(classifyLink({ type: { name: 'Relates', inward: 'relates to', outward: 'relates to' }, inwardIssue: other('X-1') })).toBeUndefined();
  });
});

describe('Jira mappers', () => {
  const issue: JiraIssue = {
    id: '10042',
    key: 'REL-7',
    fields: {
      summary: 'Ship it',
      status: { name: 'In Review', statusCategory: { key: 'indeterminate' } },
      priority: { name: 'Highest' },
      issuetype: { name: 'Story' },
      assignee: { displayName: 'Dana' },
      components: [{ name: 'core-api' }, { name: 'web' }],
      issuelinks: [
        { type: blocksType, inwardIssue: other('OPS-1') },
        { type: blocksType, inwardIssue: other('OPS-2', 'Done', 'done') },
      ],
    },
  };

  it('maps issues with site links when the site URL is known', () => {
    const e = toIssueEvidence(issue, prov(), 'https://acme.atlassian.net/');
    expect(e).toMatchObject({ key: 'REL-7', id: '10042', statusCategory: 'indeterminate', priority: 'Highest', components: ['core-api', 'web'] });
    expect(e.url).toBe('https://acme.atlassian.net/browse/REL-7');
  });

  it('extracts blocking dependencies with the blocker status', () => {
    const deps = extractDependencies(issue, prov(), undefined, new Map([['OPS-1', 'Priya']]));
    expect(deps.map((d) => [d.blockerKey, d.blockedKey, d.blockerStatusCategory, d.blockerAssigneeName])).toEqual([
      ['OPS-1', 'REL-7', 'indeterminate', 'Priya'],
      ['OPS-2', 'REL-7', 'done', undefined],
    ]);
  });

  it('maps versions to release summaries', () => {
    const r = toReleaseSummary({ id: '10001', name: 'v1', released: false, archived: false, releaseDate: '2026-12-20' }, 'REL', 'Release', 'https://acme.atlassian.net');
    expect(r).toMatchObject({ id: '10001', mode: 'live', projectKey: 'REL', released: false });
    expect(r.url).toBe('https://acme.atlassian.net/projects/REL/versions/10001');
  });
});

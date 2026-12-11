import { route } from '@forge/api';
import type { Provenance } from '../../models/common';
import type { DocumentEvidence } from '../../models/evidence';
import { safeHttpUrl } from '../../utils/safety';
import type { ProductFetcher } from '../fetcher';
import { DEFAULT_RETRY, ensureOk, hasRequestBudget, readJson, requestWithRetry, type RetryOptions } from '../http';
import { RUNBOOK_LABEL_PATTERN } from './runbook-label';

export interface RunbookPage {
  id: string;
  title: string;
  excerpt: string;
  url?: string;
  lastModified?: string;
  space?: string;
}

interface SearchResult {
  content?: { id?: string; title?: string; _links?: { webui?: string } };
  title?: string;
  excerpt?: string;
  url?: string;
  lastModified?: string;
  resultGlobalContainer?: { title?: string };
}

interface SearchResponse {
  results?: SearchResult[];
  size?: number;
  totalSize?: number;
  _links?: { base?: string };
}

export { RUNBOOK_LABEL_PATTERN };

function stripMarkup(value: string): string {
  return value.replace(/@@@(end)?hl@@@/g, '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

/** Finds runbooks in Confluence using CQL search (`GET /wiki/rest/api/search`, scope `search:confluence`). */
export class ConfluenceClient {
  constructor(
    private readonly fetcher: ProductFetcher,
    private readonly retry: RetryOptions = DEFAULT_RETRY,
  ) {}

  async searchRunbooks(label: string, limit = 100): Promise<{ pages: RunbookPage[]; truncated: boolean }> {
    if (!RUNBOOK_LABEL_PATTERN.test(label)) throw new Error('Invalid runbook label');
    if (!hasRequestBudget(this.retry)) return { pages: [], truncated: true };
    const cql = `type = page AND label = "${label}" ORDER BY lastmodified DESC`;
    const res = await requestWithRetry(
      () => this.fetcher.requestConfluence(route`/wiki/rest/api/search?cql=${cql}&limit=${limit}`, { headers: { Accept: 'application/json' } }),
      this.retry,
    );
    await ensureOk(res, 'confluence', 'Searching Confluence for runbooks');
    const body = await readJson<SearchResponse>(res, 'confluence');
    const base = body._links?.base?.replace(/\/+$/, '');
    const pages: RunbookPage[] = [];
    for (const r of body.results ?? []) {
      const id = r.content?.id;
      if (!id) continue;
      const webui = r.content?._links?.webui ?? r.url;
      pages.push({
        id,
        title: stripMarkup(r.content?.title ?? r.title ?? 'Untitled page'),
        excerpt: stripMarkup(r.excerpt ?? ''),
        url: base && webui ? safeHttpUrl(`${base}${webui.startsWith('/') ? '' : '/'}${webui}`) : undefined,
        lastModified: r.lastModified,
        space: r.resultGlobalContainer?.title,
      });
    }
    const total = body.totalSize ?? pages.length;
    return { pages, truncated: total > pages.length };
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `term` appears in `text` as a whole token (hyphenated names such as "refunds-api" included). */
export function mentions(text: string, term: string): boolean {
  const t = term.trim().toLowerCase();
  if (t.length < 2) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(t)}([^a-z0-9]|$)`).test(text.toLowerCase());
}

/**
 * Turn runbook pages into document evidence: a page covers a component when
 * its title or excerpt mentions the component name. Pages that mention the
 * project or release but no component are kept as release-level runbooks.
 */
export function toRunbookEvidence(
  pages: RunbookPage[],
  componentNames: string[],
  releaseTerms: string[],
  provenance: Provenance,
): DocumentEvidence[] {
  const docs: DocumentEvidence[] = [];
  for (const page of pages) {
    const text = `${page.title} ${page.excerpt}`;
    const covered = componentNames.filter((c) => mentions(text, c));
    const releaseLevel = covered.length === 0 && componentNames.length === 0 && releaseTerms.some((t) => mentions(text, t));
    if (covered.length === 0 && !releaseLevel) continue;
    docs.push({
      id: `confluence-${page.id}`,
      title: page.title,
      kind: 'runbook',
      componentNames: covered,
      lastUpdated: page.lastModified,
      url: page.url,
      space: page.space,
      provenance,
    });
  }
  return docs;
}

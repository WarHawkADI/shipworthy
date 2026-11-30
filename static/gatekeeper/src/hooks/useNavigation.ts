import { view } from '@forge/bridge';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DataSourceMode } from '../types';

export type Route =
  | { name: 'dashboard' }
  | { name: 'release'; releaseId: string }
  | { name: 'issue'; issueKey: string; releaseId?: string }
  | { name: 'settings' }
  | { name: 'how-it-works' };

export interface Location {
  route: Route;
  mode: DataSourceMode;
}

/** Minimal surface of the history object returned by view.createHistory(). */
interface HistoryLike {
  location: { pathname: string };
  push(path: string): void;
  listen(listener: (update: unknown) => void): () => void;
}

const SAFE_SEGMENT = /^[A-Za-z0-9._-]{1,64}$/;

export function formatPath({ route, mode }: Location): string {
  switch (route.name) {
    case 'dashboard':
      return `/${mode}`;
    case 'release':
      return `/${mode}/release/${encodeURIComponent(route.releaseId)}`;
    case 'issue':
      return `/${mode}/issue/${encodeURIComponent(route.issueKey)}${route.releaseId ? `/${encodeURIComponent(route.releaseId)}` : ''}`;
    case 'settings':
      return `/${mode}/settings`;
    case 'how-it-works':
      return `/${mode}/how-it-works`;
  }
}

export function parsePath(pathname: string): Location | undefined {
  const parts = pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  const [modePart, page, a, b] = parts;
  if (modePart !== 'live' && modePart !== 'demo') return undefined;
  const mode: DataSourceMode = modePart;
  if (!page) return { mode, route: { name: 'dashboard' } };
  if (page === 'release' && a && SAFE_SEGMENT.test(a)) return { mode, route: { name: 'release', releaseId: a } };
  if (page === 'issue' && a && SAFE_SEGMENT.test(a)) {
    return { mode, route: { name: 'issue', issueKey: a, releaseId: b && SAFE_SEGMENT.test(b) ? b : undefined } };
  }
  if (page === 'settings') return { mode, route: { name: 'settings' } };
  if (page === 'how-it-works') return { mode, route: { name: 'how-it-works' } };
  return { mode, route: { name: 'dashboard' } };
}

/**
 * Navigation for the full-page module. Uses Forge's history integration so the
 * browser back button and deep links work; falls back to in-memory state.
 */
export function useNavigation(initial: Location) {
  const [location, setLocation] = useState<Location>(initial);
  const historyRef = useRef<HistoryLike | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    view
      .createHistory()
      .then((created) => {
        if (cancelled) return;
        const history = created as unknown as HistoryLike;
        historyRef.current = history;
        const parsed = parsePath(history.location.pathname);
        if (parsed) setLocation(parsed);
        unlisten = history.listen((update) => {
          const loc = (update as { location?: { pathname?: string } })?.location ?? (update as { pathname?: string });
          const next = loc?.pathname ? parsePath(loc.pathname) : undefined;
          if (next) setLocation(next);
        });
      })
      .catch(() => {
        historyRef.current = null;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const navigate = useCallback((next: Location) => {
    if (historyRef.current) {
      historyRef.current.push(formatPath(next));
      setLocation(next);
    } else {
      setLocation(next);
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo({ top: 0 });
      } catch {
        // jsdom and some iframes do not support scrolling
      }
    }
  }, []);

  return { location, navigate };
}

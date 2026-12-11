import { router, view } from '@forge/bridge';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DataSourceMode, PublicSettings } from './types';
import { api } from './lib/api';
import { useAsync } from './hooks/useAsync';
import { useNavigation, type Location } from './hooks/useNavigation';
import { EntityNavigatorContext, type EntityNavigator } from './components/Entities';
import { ErrorState, LoadingBlock, Spinner } from './components/States';
import { InfoIcon } from './components/Icons';
import { Dashboard } from './views/Dashboard';
import { ReleaseDetail } from './views/ReleaseDetail';
import { IssueRisk } from './views/IssueRisk';
import { HowItWorks } from './views/HowItWorks';

export const PROJECT_PAGE_MODULE = 'release-gatekeeper-page';
export const ISSUE_PANEL_MODULE = 'release-gatekeeper-issue-panel';
const MODE_STORAGE_KEY = 'release-gatekeeper:mode';

interface ForgeContextLike {
  moduleKey?: string;
  extension?: { type?: string; project?: { key?: string }; issue?: { key?: string } };
}

function rememberedMode(): DataSourceMode {
  try {
    const value = window.localStorage.getItem(MODE_STORAGE_KEY);
    return value === 'demo' ? 'demo' : 'live';
  } catch {
    return 'live';
  }
}

function rememberMode(mode: DataSourceMode): void {
  try {
    window.localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // storage can be blocked in iframes; the choice simply is not remembered
  }
}

function openExternal(url: string): void {
  void router.open(url).catch(() => undefined);
}

export function App() {
  const [ctx, setCtx] = useState<ForgeContextLike | null | undefined>(undefined);
  useEffect(() => {
    view
      .getContext()
      .then((c) => setCtx(c as ForgeContextLike))
      .catch(() => setCtx(null));
  }, []);
  if (ctx === undefined) {
    return (
      <div className="rg-app">
        <LoadingBlock label="Starting Release Gatekeeper…" rows={2} />
      </div>
    );
  }
  const isPanel = ctx?.moduleKey === ISSUE_PANEL_MODULE || ctx?.extension?.type === 'jira:issuePanel';
  return isPanel ? <IssuePanelApp ctx={ctx ?? {}} /> : <ProjectPageApp />;
}

export function ProjectPageApp() {
  const initialMode = useMemo(rememberedMode, []);
  const { location, navigate } = useNavigation({ route: { name: 'dashboard' }, mode: initialMode });
  const [settingsOverride, setSettingsOverride] = useState<PublicSettings | undefined>();
  const bootKey = location.mode;
  const boot = useAsync<{ requestKey: string; response: Awaited<ReturnType<typeof api.bootstrap>> }>(
    async () => ({ requestKey: bootKey, response: await api.bootstrap(bootKey) }),
    [bootKey],
  );
  const bootData = boot.data?.requestKey === bootKey ? boot.data.response : undefined;
  const mode = location.mode;

  const previous = useRef<Location | undefined>(undefined);
  const current = useRef<Location>(location);
  useEffect(() => {
    current.current = location;
  }, [location]);
  const go = useCallback(
    (next: Location) => {
      previous.current = current.current;
      navigate(next);
    },
    [navigate],
  );

  const navigator: EntityNavigator = useMemo(
    () => ({
      openIssue: (issueKey) => {
        if (mode === 'demo') go({ mode, route: { name: 'issue', issueKey } });
        else void router.open({ target: 'issue', issueKey }).catch(() => undefined);
      },
      openUrl: openExternal,
    }),
    [go, mode],
  );

  const changeMode = (next: DataSourceMode) => {
    rememberMode(next);
    go({ mode: next, route: { name: 'dashboard' } });
  };

  const resetDemo = async () => {
    await api.resetDemo();
    await boot.reload();
    go({ mode: 'demo', route: { name: 'dashboard' } });
  };

  if (boot.error && !bootData) {
    return (
      <div className="rg-app">
        <ErrorState error={boot.error} onRetry={() => void boot.reload()} />
      </div>
    );
  }
  if (!bootData) {
    return (
      <div className="rg-app">
        <LoadingBlock label="Loading Release Gatekeeper…" rows={3} />
      </div>
    );
  }
  const data = settingsOverride ? { ...bootData, settings: settingsOverride } : bootData;
  const route = location.route;

  return (
    <EntityNavigatorContext.Provider value={navigator}>
      <main className="rg-app">
        {mode === 'demo' ? <DemoBanner applied={data.demo.appliedPatches.length} onReset={resetDemo} /> : null}
        <div style={{ marginTop: mode === 'demo' ? 16 : 0 }}>
          {route.name === 'dashboard' ? (
            <Dashboard
              key={mode}
              boot={data}
              mode={mode}
              onModeChange={changeMode}
              onOpenRelease={(releaseId) => go({ mode, route: { name: 'release', releaseId } })}
              onOpenHowItWorks={() => go({ mode, route: { name: 'how-it-works' } })}
            />
          ) : null}
          {route.name === 'release' ? (
            <ReleaseDetail
              key={`${mode}-${route.releaseId}`}
              boot={data}
              mode={mode}
              releaseId={route.releaseId}
              onBack={() => go({ mode, route: { name: 'dashboard' } })}
              onDemoStateChanged={() => void boot.reload()}
            />
          ) : null}
          {route.name === 'issue' ? (
            <IssueRisk
              mode={mode}
              issueKey={route.issueKey}
              releaseId={route.releaseId}
              onBack={() => {
                const back = previous.current;
                go(back && back.route.name !== 'issue' ? back : { mode, route: { name: 'dashboard' } });
              }}
              onOpenRelease={(releaseId) => go({ mode, route: { name: 'release', releaseId } })}
            />
          ) : null}
          {route.name === 'how-it-works' || route.name === 'settings' ? (
            <HowItWorks
              boot={data}
              onBack={() => go({ mode, route: { name: 'dashboard' } })}
              onSettingsSaved={(saved) => {
                setSettingsOverride(saved);
                // Reload so the scoring explainer shows the thresholds the server now uses.
                void boot.reload();
              }}
            />
          ) : null}
        </div>
      </main>
    </EntityNavigatorContext.Provider>
  );
}

function DemoBanner({ applied, onReset }: { applied: number; onReset: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="rg-banner rg-banner--discovery" role="note">
      <span className="rg-banner__icon">
        <InfoIcon size={16} />
      </span>
      <div className="rg-grow">
        <strong>Demo workspace</strong> — synthetic data for the Payments Platform (project PAY). Nothing shown here is read from or written to this site.
        {applied > 0 ? ` ${applied} simulated fix${applied === 1 ? '' : 'es'} applied.` : ' Use “Simulate” buttons on findings to demonstrate remediation.'}
      </div>
      {confirming ? (
        <div className="rg-row">
          <span className="rg-small">Clear simulated fixes, demo assessments and demo decisions?</span>
          <button
            type="button"
            className="rg-button rg-button--small rg-button--danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onReset();
              } finally {
                setBusy(false);
                setConfirming(false);
              }
            }}
          >
            {busy ? <Spinner label="Resetting" /> : null} Reset
          </button>
          <button type="button" className="rg-button rg-button--small" onClick={() => setConfirming(false)} disabled={busy}>
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className="rg-button rg-button--small" onClick={() => setConfirming(true)}>
          Reset demo
        </button>
      )}
    </div>
  );
}

export function IssuePanelApp({ ctx }: { ctx: ForgeContextLike }) {
  // The local preview has no Jira site, so it renders the panel against the demo workspace.
  const previewMode = import.meta.env.MODE === 'preview';
  const mode: DataSourceMode = previewMode ? 'demo' : 'live';
  const issueKey = previewMode ? 'PAY-201' : ctx.extension?.issue?.key;
  const projectKey = ctx.extension?.project?.key;

  const navigator: EntityNavigator = useMemo(
    () => ({
      openIssue: (key) => void router.open({ target: 'issue', issueKey: key }).catch(() => undefined),
      openUrl: openExternal,
    }),
    [],
  );

  return (
    <EntityNavigatorContext.Provider value={navigator}>
      <main className="rg-app rg-app--panel">
        <IssueRisk
          mode={mode}
          issueKey={issueKey}
          embedded
          onOpenRelease={(releaseId) => {
            if (!projectKey) return;
            void router
              .navigate({ target: 'module', moduleKey: PROJECT_PAGE_MODULE, projectKey, path: `/live/release/${releaseId}` })
              .catch(() => undefined);
          }}
        />
      </main>
    </EntityNavigatorContext.Provider>
  );
}

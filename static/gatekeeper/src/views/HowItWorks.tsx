import { useState } from 'react';
import type { BootstrapResponse, EvidenceCategory, PublicSettings, RiskCategory, Severity } from '../types';
import { api } from '../lib/api';
import { RISK_LEVEL_LABEL, SEVERITY_LABEL, sentenceCase } from '../lib/format';
import { EVIDENCE_LABELS, OPTIONAL_EVIDENCE_CATEGORIES, STATUS_LABEL } from '../lib/shared';
import { ArrowLeftIcon, BookIcon, BoxIcon, BugIcon, CheckCircleIcon, IssueIcon, LinkIcon, PullRequestIcon, RocketIcon, ShieldIcon, WrenchIcon } from '../components/Icons';
import { ErrorState, Spinner } from '../components/States';

const SOURCES: Array<{ icon: React.JSX.Element; name: string; what: string; how: string }> = [
  { icon: <IssueIcon size={16} />, name: 'Work items & scope', what: 'Work items in the fix version and whether they are done', how: 'Jira REST (enhanced JQL search)' },
  { icon: <LinkIcon size={16} />, name: 'Blocking dependencies', what: '“is blocked by” / “depends on” links and the blocker’s status', how: 'Jira issue links' },
  { icon: <PullRequestIcon size={16} />, name: 'Pull requests', what: 'Open or draft pull requests linked to release work', how: 'Teamwork Graph curated query' },
  { icon: <RocketIcon size={16} />, name: 'Deployments', what: 'Latest deployment per pipeline and environment', how: 'Teamwork Graph curated query' },
  { icon: <BugIcon size={16} />, name: 'Vulnerabilities', what: 'Open vulnerabilities linked to release work', how: 'Teamwork Graph persisted query' },
  { icon: <WrenchIcon size={16} />, name: 'Builds', what: 'Latest build per pipeline', how: 'Teamwork Graph persisted query' },
  { icon: <BoxIcon size={16} />, name: 'Components', what: 'Components touched, owners and service health', how: 'Jira project components (health in demo data)' },
  { icon: <BookIcon size={16} />, name: 'Runbooks', what: 'A runbook per component, updated within policy', how: 'Confluence CQL search by label' },
];

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export function HowItWorks({ boot, onBack, onSettingsSaved }: { boot: BootstrapResponse; onBack: () => void; onSettingsSaved: (settings: PublicSettings) => void }) {
  const policy = boot.policy;
  const categories = Object.entries(policy.categories) as Array<[RiskCategory, { label: string; weight: number; cap: number }]>;
  return (
    <div className="rg-stack rg-stack--loose">
      <div>
        <button type="button" className="rg-button rg-button--subtle rg-button--small" onClick={onBack}>
          <ArrowLeftIcon size={12} /> All releases
        </button>
      </div>
      <header className="rg-brand">
        <div className="rg-brand__mark">
          <ShieldIcon size={22} />
        </div>
        <div>
          <h1>How Shipworthy decides</h1>
          <div className="rg-brand__subtitle">One deterministic engine behind the Jira app, the Rovo agent and the MCP tools.</div>
        </div>
      </header>

      <section className="rg-grid rg-grid--two">
        <div className="rg-card rg-stack rg-stack--tight">
          <h2 className="rg-heading-3">1. Connected engineering context</h2>
          <p className="rg-muted">Evidence is discovered from the tools your team already uses, with your own permissions. No checklists to maintain.</p>
        </div>
        <div className="rg-card rg-stack rg-stack--tight">
          <h2 className="rg-heading-3">2. Deterministic, explainable risk</h2>
          <p className="rg-muted">Explicit weights, caps and gates produce the same score for the same evidence. Every finding explains what, why, where and what next.</p>
        </div>
        <div className="rg-card rg-stack rg-stack--tight">
          <h2 className="rg-heading-3">3. Missing data is never “safe”</h2>
          <p className="rg-muted">
            Unavailable or unlinked evidence lowers confidence. With too little evidence the verdict is “Needs investigation”, even when the score is low. Admins can mark sources the team does not use as optional; anything those sources do report still counts.
          </p>
        </div>
        <div className="rg-card rg-stack rg-stack--tight">
          <h2 className="rg-heading-3">4. Ask anywhere, decide with an audit trail</h2>
          <p className="rg-muted">Ask the Rovo agent “Is v2.4.0 safe to deploy?” or call the MCP tools from Claude Code or Cursor. Go/No-Go decisions are append-only.</p>
        </div>
        <div className="rg-card rg-stack rg-stack--tight">
          <h2 className="rg-heading-3">5. See the blast radius</h2>
          <p className="rg-muted">
            The map shows every component a release touches, how much risk each work item carries, and which blockers reach in from outside the
            release.
          </p>
        </div>
        <div className="rg-card rg-stack rg-stack--tight">
          <h2 className="rg-heading-3">6. Plan the path to Go</h2>
          <p className="rg-muted">
            Each remediation step shows the projected score and verdict once it and every earlier step are done, re-scored by the same engine so caps are
            respected. Tick any fixes, or ask the agent “what if we fix X?”, for an exact what-if. Projections assume today's evidence.
          </p>
        </div>
      </section>

      <section className="rg-card rg-card--flush">
        <div style={{ padding: '16px 20px 0' }}>
          <h2 className="rg-heading-3">Evidence sources</h2>
        </div>
        <div className="rg-table-wrap">
          <table className="rg-table">
            <thead>
              <tr>
                <th>Signal</th>
                <th>What is checked</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {SOURCES.map((s) => (
                <tr key={s.name}>
                  <td>
                    <span className="rg-row">
                      {s.icon} <strong>{s.name}</strong>
                    </span>
                  </td>
                  <td className="rg-muted">{s.what}</td>
                  <td className="rg-small">{s.how}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rg-grid rg-grid--two" style={{ alignItems: 'start' }}>
        <div className="rg-card rg-card--flush">
          <div style={{ padding: '16px 20px 0' }}>
            <h2 className="rg-heading-3">Scoring policy</h2>
            <p className="rg-muted rg-small">Points = weight × severity multiplier, capped per category, clamped to 100. Policy {policy.version}.</p>
          </div>
          <table className="rg-table rg-table--compact">
            <thead>
              <tr>
                <th>Category</th>
                <th>Weight</th>
                <th>Cap</th>
              </tr>
            </thead>
            <tbody>
              {categories.map(([key, c]) => (
                <tr key={key}>
                  <td>{c.label}</td>
                  <td>{c.weight}</td>
                  <td>{c.cap}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="rg-stack">
          <div className="rg-card rg-stack rg-stack--tight">
            <h2 className="rg-heading-3">Severity multipliers</h2>
            <div className="rg-row">
              {SEVERITIES.map((s) => (
                <span key={s} className="rg-chip">
                  {SEVERITY_LABEL[s]} × {policy.severityMultipliers[s]}
                </span>
              ))}
            </div>
            <h2 className="rg-heading-3" style={{ marginTop: 8 }}>Risk levels</h2>
            <div className="rg-row">
              {(Object.keys(policy.riskLevels) as Array<keyof typeof policy.riskLevels>).map((level) => (
                <span key={level} className="rg-chip">
                  {RISK_LEVEL_LABEL[level]} ≥ {policy.riskLevels[level]}
                </span>
              ))}
            </div>
          </div>
          <div className="rg-card rg-stack rg-stack--tight">
            <h2 className="rg-heading-3">Verdicts (evaluated in order)</h2>
            <ol style={{ margin: 0, paddingLeft: 18 }} className="rg-stack rg-stack--tight">
              <li>
                <strong>{STATUS_LABEL.NO_GO}</strong> — any gate (critical blocker, critical vulnerability, failed production deployment) or score ≥ {policy.thresholds.noGo}.
              </li>
              <li>
                <strong>{STATUS_LABEL.NEEDS_INVESTIGATION}</strong> — work items or dependencies unverified, coverage &lt; {policy.evidence.minCoveragePercent}% or confidence &lt;{' '}
                {policy.evidence.minConfidenceForGo}%.
              </li>
              <li>
                <strong>{STATUS_LABEL.GO_WITH_CONDITIONS}</strong> — a high-severity finding or score ≥ {policy.thresholds.conditionalGo}.
              </li>
              <li>
                <strong>{STATUS_LABEL.GO}</strong> — otherwise.
              </li>
            </ol>
          </div>
        </div>
      </section>

      <section className="rg-card rg-stack rg-stack--tight">
        <h2 className="rg-heading-3">Formal &amp; research foundations</h2>
        <ul style={{ margin: 0, paddingLeft: 18 }} className="rg-stack rg-stack--tight">
          <li>
            <strong>Sound evidential risk intervals [R_min, R_max] &amp; Subjective Logic</strong> — one-sided belief/disbelief/uncertainty tuples
            (Jøsang 2016; Denœux 2019; Assurance 2.0) prevent unrelated passing checks from washing out verified blockers while exposing epistemic risk ceilings.
          </li>
          <li>
            <strong>Exact Owen-Shapley attribution (BigInt DP)</strong> — cooperative game-theoretic allocation with risk categories as coalitions
            (Owen 1977; Yamazaki &amp; Matsui 2025) satisfies exact efficiency, symmetry and quotient axioms under category caps and clamping.
          </li>
          <li>
            <strong>Multi-hop blast-radius graph intelligence</strong> — Tarjan SCC deadlock detection, leaky Noisy-OR cascade bounds [L, U] via
            log-free max-product Dijkstra, structural chokepoints, Hassan change dispersion and Avelino bus factor.
          </li>
          <li>
            <strong>Exact Pareto actionable recourse &amp; Picard-closed descoping</strong> — monotone DP with CXp irredundancy verification,
            formal preclusion certificates (ICLR 2024) and dependency-closed Fix-vs-Descope trade-offs.
          </li>
          <li>
            <strong>Cryptographic transparency</strong> — RFC 8785 JCS canonicalization, FIPS 180-4 SHA-256, in-toto/SLSA VSA readiness certificates,
            hash-chained RFC 9162 Merkle decision logs and C2SP checkpoints for offline verification without egress.
          </li>
        </ul>
      </section>

      <section className="rg-card rg-stack rg-stack--tight">
        <h2 className="rg-heading-3">Privacy and permissions</h2>
        <ul style={{ margin: 0, paddingLeft: 18 }} className="rg-stack rg-stack--tight">
          <li>Runs entirely on Atlassian Forge. No external servers, no third-party AI services, no outbound egress.</li>
          <li>Every Jira, Confluence and Teamwork Graph request is made as you, so you only see what you can already access.</li>
          <li>Live assessments are cached per user. Decisions are stored in Forge storage with aggregate assessment snapshots only.</li>
          <li>The Rovo agent and MCP tools relay the engine’s results; they never compute or invent scores.</li>
        </ul>
      </section>

      <SettingsCard boot={boot} onSaved={onSettingsSaved} />
    </div>
  );
}

function SettingsCard({ boot, onSaved }: { boot: BootstrapResponse; onSaved: (settings: PublicSettings) => void }) {
  const editable = boot.capabilities.canEditSettings;
  const [form, setForm] = useState({
    runbookLabel: boot.settings.runbookLabel,
    decisionPermission: boot.settings.decisionPermission,
    conditionalGo: String(boot.settings.thresholds.conditionalGo),
    noGo: String(boot.settings.thresholds.noGo),
    staleAfterDays: String(boot.settings.staleAfterDays),
    minCoveragePercent: String(boot.settings.minCoveragePercent),
    minConfidenceForGo: String(boot.settings.minConfidenceForGo),
  });
  const [optionalEvidence, setOptionalEvidence] = useState<EvidenceCategory[]>(boot.settings.optionalEvidence ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>();
  const [saved, setSaved] = useState(false);

  const update = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: e.target.value }));
  };

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      const result = await api.saveSettings({
        runbookLabel: form.runbookLabel,
        decisionPermission: form.decisionPermission,
        conditionalGo: Number(form.conditionalGo),
        noGo: Number(form.noGo),
        staleAfterDays: Number(form.staleAfterDays),
        minCoveragePercent: Number(form.minCoveragePercent),
        minConfidenceForGo: Number(form.minConfidenceForGo),
        optionalEvidence,
      });
      onSaved(result);
      setSaved(true);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const toggleOptional = (category: EvidenceCategory) => {
    setSaved(false);
    setOptionalEvidence((current) =>
      current.includes(category) ? current.filter((c) => c !== category) : OPTIONAL_EVIDENCE_CATEGORIES.filter((c) => c === category || current.includes(c)),
    );
  };

  const field = (key: keyof typeof form, label: string, type: 'text' | 'number' = 'number', help?: string) => (
    <label className="rg-field">
      <span className="rg-label">{label}</span>
      <input className="rg-input" type={type} value={form[key]} onChange={update(key)} disabled={!editable || saving} />
      {help ? <span className="rg-subtlest">{help}</span> : null}
    </label>
  );

  return (
    <section className="rg-card rg-stack" aria-label="Settings">
      <div className="rg-row rg-row--between">
        <h2 className="rg-heading-3">Policy settings</h2>
        {!editable ? <span className="rg-lozenge">Read only · Jira admins can edit</span> : null}
      </div>
      <div className="rg-grid rg-grid--two">
        {field('runbookLabel', 'Confluence runbook label', 'text', 'Pages with this label are treated as runbooks.')}
        <label className="rg-field">
          <span className="rg-label">Permission required to record decisions</span>
          <select className="rg-select" value={form.decisionPermission} onChange={update('decisionPermission')} disabled={!editable || saving}>
            <option value="EDIT_ISSUES">Edit work items</option>
            <option value="ADMINISTER_PROJECTS">Administer projects</option>
          </select>
        </label>
        {field('conditionalGo', 'Go-with-conditions threshold (score)')}
        {field('noGo', 'No-Go threshold (score)')}
        {field('staleAfterDays', 'Runbook freshness (days)')}
        {field('minCoveragePercent', 'Minimum evidence coverage for Go (%)')}
        {field('minConfidenceForGo', 'Minimum confidence for Go (%)')}
      </div>
      <fieldset className="rg-fieldset">
        <legend className="rg-label">Optional evidence sources</legend>
        <p className="rg-subtlest" id="rg-optional-help">
          Tick the sources your team does not connect to Jira. When an optional source is not configured or has nothing linked, it no longer lowers
          coverage or confidence. Anything it does report still counts, and errors or partial results still lower confidence. Work items and dependencies
          are always required.
        </p>
        <div className="rg-row">
          {OPTIONAL_EVIDENCE_CATEGORIES.map((category) => (
            <label key={category} className="rg-checkbox">
              <input
                type="checkbox"
                checked={optionalEvidence.includes(category)}
                onChange={() => toggleOptional(category)}
                disabled={!editable || saving}
                aria-describedby="rg-optional-help"
              />
              {sentenceCase(EVIDENCE_LABELS[category])}
            </label>
          ))}
        </div>
      </fieldset>
      {error ? <ErrorState error={error} /> : null}
      {editable ? (
        <div className="rg-row">
          <button type="button" className="rg-button rg-button--primary" onClick={() => void save()} disabled={saving}>
            {saving ? <Spinner label="Saving" /> : null} Save settings
          </button>
          {saved ? (
            <span className="rg-row" role="status" style={{ color: 'var(--rg-success)' }}>
              <CheckCircleIcon size={14} /> Saved. New assessments use the updated policy.
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

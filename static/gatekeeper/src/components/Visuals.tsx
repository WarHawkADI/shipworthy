import type { CoverageState, ReadinessStatus, RiskLevel, Severity } from '../types';
import { STATUS_LABEL } from '../lib/shared';
import { COVERAGE_LABEL, coverageTone, RISK_LEVEL_COLOR, RISK_LEVEL_LABEL, SEVERITY_LABEL, STATUS_DESCRIPTION } from '../lib/format';
import { AlertIcon, CheckCircleIcon, InfoIcon, XCircleIcon } from './Icons';

export function ScoreGauge({ score, level, size = 132, caption = 'Risk' }: { score: number; level: RiskLevel; size?: number; caption?: string }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const sweep = 0.75 * c;
  const value = Math.max(0, Math.min(100, score));
  const fontSize = Math.round(size * (size < 96 ? 0.32 : 0.27));
  return (
    <div className="rg-gauge" style={{ width: size, height: size }} role="img" aria-label={`Risk score ${value} out of 100, ${RISK_LEVEL_LABEL[level]}`}>
      <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--ds-background-neutral, #091e420f)" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${sweep} ${c}`} transform="rotate(135 50 50)" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={RISK_LEVEL_COLOR[level]}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${(sweep * value) / 100} ${c}`}
          transform="rotate(135 50 50)"
        />
      </svg>
      <div className="rg-gauge__label">
        <span className="rg-gauge__score" style={{ fontSize }}>
          {value}
        </span>
        {size >= 96 ? <span className="rg-gauge__caption">{`${caption} · ${RISK_LEVEL_LABEL[level]}`}</span> : null}
      </div>
    </div>
  );
}

const STATUS_ICON: Record<ReadinessStatus, React.JSX.Element> = {
  GO: <CheckCircleIcon size={14} />,
  GO_WITH_CONDITIONS: <AlertIcon size={14} />,
  NO_GO: <XCircleIcon size={14} />,
  NEEDS_INVESTIGATION: <InfoIcon size={14} />,
};

export function VerdictBadge({ status, large = false }: { status: ReadinessStatus; large?: boolean }) {
  return (
    <span className={`rg-verdict rg-verdict--${status}${large ? ' rg-verdict--large' : ''}`} title={STATUS_DESCRIPTION[status]}>
      {STATUS_ICON[status]}
      {STATUS_LABEL[status]}
    </span>
  );
}

const SEVERITY_TONE: Record<Severity, string> = {
  critical: 'bold-danger',
  high: 'orange',
  medium: 'warning',
  low: 'neutral',
  info: 'info',
};

export function SeverityLozenge({ severity }: { severity: Severity }) {
  return <span className={`rg-lozenge rg-lozenge--${SEVERITY_TONE[severity]}`}>{SEVERITY_LABEL[severity]}</span>;
}

const LEVEL_TONE: Record<RiskLevel, string> = {
  low: 'success',
  moderate: 'warning',
  elevated: 'orange',
  high: 'danger',
  critical: 'bold-danger',
};

export function RiskLevelLozenge({ level }: { level: RiskLevel }) {
  return <span className={`rg-lozenge rg-lozenge--${LEVEL_TONE[level]}`}>{RISK_LEVEL_LABEL[level]}</span>;
}

export function CoverageLozenge({ state }: { state: CoverageState }) {
  return <span className={`rg-lozenge rg-lozenge--${coverageTone(state)}`}>{COVERAGE_LABEL[state]}</span>;
}

export function Lozenge({ tone = 'neutral', children }: { tone?: string; children: React.ReactNode }) {
  return <span className={`rg-lozenge rg-lozenge--${tone}`}>{children}</span>;
}

export function Meter({ value, tone = 'brand', label }: { value: number; tone?: 'brand' | 'success' | 'warning' | 'danger'; label: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="rg-meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={label}>
      <div className={`rg-meter__fill${tone === 'brand' ? '' : ` rg-meter__fill--${tone}`}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Sparkline({ values, width = 120, height = 32, label }: { values: number[]; width?: number; height?: number; label: string }) {
  if (values.length < 2) return <span className="rg-subtlest">Trend appears after the next assessment</span>;
  const pad = 3;
  const step = (width - pad * 2) / (values.length - 1);
  const y = (v: number) => pad + (height - pad * 2) * (1 - Math.max(0, Math.min(100, v)) / 100);
  const pointsAttr = values.map((v, i) => `${(pad + i * step).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const last = values[values.length - 1] ?? 0;
  const first = values[0] ?? 0;
  const stroke = last < first ? 'var(--ds-background-success-bold, #1f845a)' : last > first ? 'var(--ds-background-danger-bold, #c9372c)' : 'var(--ds-border-bold, #758195)';
  return (
    <svg width={width} height={height} role="img" aria-label={label}>
      <polyline points={pointsAttr} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pad + (values.length - 1) * step} cy={y(last)} r="3" fill={stroke} />
    </svg>
  );
}

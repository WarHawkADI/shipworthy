import { ApiCallError } from '../lib/api';
import { AlertIcon, RefreshIcon } from './Icons';

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="rg-spinner" role="status" aria-label={label} />;
}

export function Skeleton({ height = 16, width = '100%' }: { height?: number; width?: number | string }) {
  return <div className="rg-skeleton" style={{ height, width }} aria-hidden="true" />;
}

export function LoadingBlock({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div className="rg-stack" aria-busy="true">
      <div className="rg-row rg-muted">
        <Spinner label={label} />
        <span>{label}</span>
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={i === 0 ? 96 : 56} />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="rg-empty">
      {icon}
      <div className="rg-empty__title">{title}</div>
      {description ? <div style={{ maxWidth: 520 }}>{description}</div> : null}
      {actions ? <div className="rg-row">{actions}</div> : null}
    </div>
  );
}

export function describeError(error: unknown): { title: string; message: string; hint?: string } {
  if (error instanceof ApiCallError) {
    const titles: Record<string, string> = {
      FORBIDDEN: 'You do not have access',
      NOT_FOUND: 'Not found',
      CONSENT_REQUIRED: 'Permission needed',
      VALIDATION: 'Invalid request',
      UNAVAILABLE: 'Not available here',
      TOO_LARGE: 'Release too large',
      UPSTREAM: 'A connected service failed',
      NETWORK: 'Connection problem',
    };
    return { title: titles[error.code] ?? 'Something went wrong', message: error.message, hint: error.hint };
  }
  return { title: 'Something went wrong', message: 'An unexpected error occurred. Please retry.' };
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { title, message, hint } = describeError(error);
  return (
    <div className="rg-banner rg-banner--danger" role="alert">
      <span className="rg-banner__icon">
        <AlertIcon size={18} />
      </span>
      <div className="rg-grow rg-stack rg-stack--tight">
        <strong>{title}</strong>
        <span>{message}</span>
        {hint ? <span className="rg-muted">{hint}</span> : null}
      </div>
      {onRetry ? (
        <button type="button" className="rg-button" onClick={onRetry}>
          <RefreshIcon size={14} /> Retry
        </button>
      ) : null}
    </div>
  );
}

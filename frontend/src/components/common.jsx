import { STATUS_LABELS, countdown } from '../lib/format.js';

export function StatusBadge({ status }) {
  return <span className={`badge badge-${status.toLowerCase()}`}>{STATUS_LABELS[status] ?? status}</span>;
}

export function Loading({ text = 'Loading…' }) {
  return (
    <div className="state-box" role="status">
      <span className="spinner" aria-hidden="true" />
      {text}
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert alert-error" role="alert">
      <span>{error.message}</span>
      {onRetry && (
        <button type="button" className="btn btn-small" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}

// Short countdown used in tables.
export function CountdownText({ target, now, status }) {
  if (status === 'UPCOMING') return <span className="muted">starts in {countdown(target - now)}</span>;
  if (status !== 'ACTIVE') return null;
  const left = target - now;
  return <span className={`mono ${left < 10 * 60000 ? 'text-warn' : ''}`}>{countdown(left)}</span>;
}

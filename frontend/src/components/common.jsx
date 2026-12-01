import { STATUS_LABELS, countdown } from '../lib/format.js';
import Icon from './Icon.jsx';

export function StatusBadge({ status }) {
  return (
    <span className={`badge badge-${status.toLowerCase()}`}>
      <span className="badge-dot" aria-hidden="true" />
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

export function PageHeader({ eyebrow, title, subtitle, actions, children }) {
  return (
    <header className="page-head">
      <div className="page-head-text">
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
        {children}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Loading({ text = 'Loading…' }) {
  return (
    <div className="state-box" role="status">
      <span className="spinner" aria-hidden="true" />
      {text}
    </div>
  );
}

export function Skeleton({ className = '' }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert alert-error" role="alert">
      <Icon name="alert" size={16} />
      <span className="alert-text">{error.message}</span>
      {onRetry && (
        <button type="button" className="btn btn-small" onClick={onRetry}>Try again</button>
      )}
    </div>
  );
}

export function EmptyState({ title, children }) {
  return (
    <div className="empty">
      <span className="empty-icon" aria-hidden="true"><Icon name="search" size={18} /></span>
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

export function money(cents, currency = 'USD') {
  if (cents == null) return '—';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
}

export function dateTime(ms) {
  if (ms == null) return '—';
  return new Date(ms).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

export function timeOnly(ms, withSeconds = false) {
  return new Date(ms).toLocaleTimeString('en-GB', {
    hour: '2-digit', minute: '2-digit', ...(withSeconds ? { second: '2-digit' } : {}),
  });
}

// Shows "14:05" for today and "28 Nov, 14:05" for other days.
export function smartTime(ms, now = Date.now()) {
  const sameDay = new Date(ms).toDateString() === new Date(now).toDateString();
  return sameDay ? timeOnly(ms) : dateTime(ms);
}

export function dateOnly(isoDate) {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

// "15 Dec", or "15 Dec 2027" when not this year.
export function shortDate(isoDate) {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  const opts = { day: '2-digit', month: 'short', ...(y !== new Date().getFullYear() && { year: 'numeric' }) };
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', opts);
}

// 00:04:32 for short times, "2d 4h" for long ones.
export function countdown(ms) {
  if (ms <= 0) return '00:00:00';
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  return [hours, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function timeAgo(ms, now = Date.now()) {
  const diff = Math.max(0, now - ms);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export const STATUS_LABELS = {
  UPCOMING: 'Upcoming',
  ACTIVE: 'Active',
  CLOSED: 'Closed',
  FORCE_CLOSED: 'Force closed',
};

export const TRIGGER_OPTIONS = [
  {
    value: 'BID_RECEIVED',
    label: 'Any new bid',
    help: 'Extend when any supplier places a bid in the last X minutes.',
  },
  {
    value: 'ANY_RANK_CHANGE',
    label: 'Any rank change',
    help: 'Extend when any supplier moves up or down in the ranking in the last X minutes.',
  },
  {
    value: 'L1_CHANGE',
    label: 'L1 change',
    help: 'Extend only when a different supplier becomes the lowest bidder (L1) in the last X minutes.',
  },
];

export const triggerLabel = (value) => TRIGGER_OPTIONS.find((t) => t.value === value)?.label ?? '—';

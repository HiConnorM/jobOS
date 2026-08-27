import type { SalaryPeriod } from '../types/job.js';

const PERIOD_LABEL: Record<SalaryPeriod, string> = {
  year: '/yr',
  month: '/mo',
  week: '/wk',
  day: '/day',
  hour: '/hr',
  unknown: '',
};

function compactMoney(value: number): string {
  if (value >= 1000) {
    const k = value / 1000;
    const rounded = Math.round(k * 10) / 10;
    return `$${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}K`;
  }
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

/** "$120K – $150K/yr", "$60/hr", "$120K+/yr" — compact enough for a table cell. */
export function formatSalaryRange(
  min: number | null,
  max: number | null,
  period: SalaryPeriod | null,
): string | null {
  if (min === null && max === null) return null;
  const suffix = period ? PERIOD_LABEL[period] : '';
  const fmt = period === 'hour' ? (v: number) => `$${Math.round(v)}` : compactMoney;
  if (min !== null && max !== null) {
    if (min === max) return `${fmt(min)}${suffix}`;
    return `${fmt(min)} – ${fmt(max)}${suffix}`;
  }
  if (min !== null) return `${fmt(min)}+${suffix}`;
  return `up to ${fmt(max!)}${suffix}`;
}

export function formatRelativeDate(iso: string | null, now = new Date()): string {
  if (!iso) return '—';
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '—';
  const diffMs = now.getTime() - then.getTime();
  const day = 86_400_000;
  const days = Math.floor(diffMs / day);
  if (days < 0) return then.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  if (days === 0) {
    const hours = Math.floor(diffMs / 3_600_000);
    if (hours < 1) return 'just now';
    return `${hours}h ago`;
  }
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export function formatPercent(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

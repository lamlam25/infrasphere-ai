/* ---------------------------------------------------------------------------
 * Display helpers shared by every page. Pure presentation — no data invention.
 * ------------------------------------------------------------------------- */

import type { StatusTone } from '../components/ui';

/** `human_approval_decision` → `Human approval decision`. */
export function humanize(value: string | null | undefined): string {
  if (!value) return '';
  return String(value)
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

/** `7 Dec 2026, 14:05` in the user's locale. Returns `fallback` for empty input. */
export function formatDateTime(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** First `n` characters of a hash or id, for compact display. */
export function shortHash(value: string | null | undefined, n = 10): string {
  if (!value) return '—';
  return value.length > n ? `${value.slice(0, n)}…` : value;
}

/** Severity → status tone. Colour is never the only signal: always pair with a label. */
export function severityTone(severity: string | null | undefined): StatusTone {
  switch ((severity ?? '').toLowerCase()) {
    case 'critical':
      return 'bad';
    case 'high':
      return 'warn';
    case 'medium':
      return 'neutral';
    case 'low':
      return 'neutral';
    default:
      return 'neutral';
  }
}

/** Incident workflow status → status tone. Mirrors the backend IncidentStatus enum. */
export function incidentStatusTone(status: string | null | undefined): StatusTone {
  switch ((status ?? '').toLowerCase()) {
    case 'approved':
    case 'closed':
      return 'good';
    case 'pending_approval':
    case 'recommendation_ready':
      return 'warn';
    case 'rejected':
      return 'bad';
    case 'analyzing':
      return 'accent';
    default:
      return 'neutral';
  }
}

/** Approval status → status tone. Mirrors the backend ApprovalStatus enum. */
export function approvalStatusTone(status: string | null | undefined): StatusTone {
  switch ((status ?? '').toLowerCase()) {
    case 'approved':
      return 'good';
    case 'pending':
    case 'needs_revision':
      return 'warn';
    case 'rejected':
      return 'bad';
    default:
      return 'neutral';
  }
}

/** Agent run status → status tone. Mirrors the backend AgentRunStatus enum. */
export function runStatusTone(status: string | null | undefined): StatusTone {
  switch ((status ?? '').toLowerCase()) {
    case 'completed':
      return 'good';
    case 'running':
    case 'pending':
      return 'accent';
    case 'paused':
      return 'warn';
    case 'failed':
    case 'circuit_broken':
      return 'bad';
    default:
      return 'neutral';
  }
}

/** Pull the most useful message out of an axios / fetch error. */
export function errorMessage(err: unknown, fallback: string): string {
  const anyErr = err as { response?: { status?: number; data?: { detail?: unknown } }; message?: string };
  const detail = anyErr?.response?.data?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: string };
    if (first?.msg) return first.msg;
  }
  const status = anyErr?.response?.status;
  if (status === 404) return `${fallback} The server does not provide this endpoint (HTTP 404) — the backend may be running an older version.`;
  if (status === 403) return 'Your role is not allowed to do this.';
  if (anyErr?.message) return anyErr.message;
  return fallback;
}

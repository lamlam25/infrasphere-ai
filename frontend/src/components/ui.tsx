import React, { useEffect, useId, useState } from 'react';
import { Check, ChevronDown, Copy, Info, X } from 'lucide-react';

/* ---------------------------------------------------------------------------
 * Shared UI primitives.
 * Every page uses these so spacing, type scale and status treatment stay
 * consistent. Status is always carried by a text label, never colour alone.
 * ------------------------------------------------------------------------- */

/** Page-level title block. `eyebrow` is optional context, not a badge. */
export const PageHeader: React.FC<{
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}> = ({ eyebrow, title, description, actions }) => (
  <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
    <div className="min-w-0">
      {eyebrow && <div className="eyebrow mb-2">{eyebrow}</div>}
      <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
      {description && (
        <p className="meta-text mt-2 max-w-3xl leading-relaxed">{description}</p>
      )}
    </div>
    {actions && <div className="flex shrink-0 flex-wrap items-center gap-3">{actions}</div>}
  </div>
);

/** A titled region. `actions` sits on the title row, not in a nested card. */
export const Section: React.FC<{
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}> = ({ title, description, actions, children, className = '', bodyClassName = '' }) => (
  <section className={`panel ${className}`}>
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-6 py-5">
      <div className="min-w-0">
        <h2 className="panel-title">{title}</h2>
        {description && <p className="meta-text mt-1 max-w-3xl">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
    <div className={`px-6 py-5 ${bodyClassName}`}>{children}</div>
  </section>
);

/** Status pill. `tone` drives colour; `label` always carries the meaning. */
export type StatusTone = 'good' | 'warn' | 'bad' | 'neutral' | 'accent';

export const StatusPill: React.FC<{
  tone: StatusTone;
  label: string;
  title?: string;
  dot?: boolean;
}> = ({ tone, label, title, dot = true }) => {
  const toneClass = {
    good: 'pill-good',
    warn: 'pill-warn',
    bad: 'pill-bad',
    neutral: 'pill-neutral',
    accent: 'pill-accent',
  }[tone];

  const dotClass = {
    good: 'bg-status-good',
    warn: 'bg-status-warn',
    bad: 'bg-status-bad',
    neutral: 'bg-ink-faint',
    accent: 'bg-accent',
  }[tone];

  return (
    <span className={`pill ${toneClass}`} title={title}>
      {dot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />}
      {label}
    </span>
  );
};

/** Neutral tag for skills, capabilities and other non-status labels. */
export const Tag: React.FC<{ children: React.ReactNode; title?: string }> = ({ children, title }) => (
  <span className="tag" title={title}>
    {children}
  </span>
);

/** Labelled meter used for score sub-factors. */
export const Meter: React.FC<{
  label: string;
  value: number;
  weight?: number;
  hint?: string;
}> = ({ label, value, weight, hint }) => {
  const pct = Math.max(0, Math.min(100, value * 100));
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-ink-muted">
          {label}
          {weight !== undefined && (
            <span className="ml-1.5 font-mono text-xs text-ink-faint">×{weight.toFixed(2)}</span>
          )}
        </span>
        <span className="font-mono text-sm font-semibold tabular-nums text-ink">
          {pct.toFixed(0)}%
        </span>
      </div>
      <div
        className="meter"
        role="meter"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={hint ?? label}
        title={hint}
      >
        <div className="meter-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

/** Consistent loading placeholder. */
export const LoadingState: React.FC<{ label?: string }> = ({ label = 'Loading…' }) => (
  <div className="flex items-center justify-center gap-3 py-12 text-ink-muted">
    <span className="h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-accent" aria-hidden="true" />
    <span className="text-sm">{label}</span>
  </div>
);

/** Consistent empty state. */
export const EmptyState: React.FC<{
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line bg-surface-sunken px-6 py-12 text-center">
    <p className="text-base font-semibold text-ink">{title}</p>
    {description && <p className="meta-text max-w-md">{description}</p>}
    {action}
  </div>
);

/** Consistent error state. Shows the real reason, never a generic message. */
export const ErrorState: React.FC<{
  title?: string;
  reason: string;
  action?: React.ReactNode;
}> = ({ title = 'Could not load this data', reason, action }) => (
  <div
    role="alert"
    className="flex flex-col items-start gap-3 rounded-xl border border-status-bad/40 bg-status-bad-soft px-6 py-6"
  >
    <div className="flex items-center gap-2">
      <StatusPill tone="bad" label="Error" />
      <p className="text-base font-semibold text-ink">{title}</p>
    </div>
    <p className="text-sm leading-relaxed text-ink-muted">{reason}</p>
    {action}
  </div>
);

/** Page width wrapper: fills the content area up to 1440px. */
export const PageContainer: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => (
  <div className={`mx-auto flex w-full max-w-[1440px] flex-col gap-6 ${className}`}>{children}</div>
);

/**
 * "About this page" popover. Technical detail and benchmark claims live here
 * instead of in the page header. Same pattern as WorkforceOS "How scoring works".
 */
export const AboutPopover: React.FC<{
  label?: string;
  title?: string;
  children: React.ReactNode;
}> = ({ label = 'About this page', title, children }) => {
  const [open, setOpen] = useState(false);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup="dialog"
        className="btn btn-secondary gap-2"
      >
        <Info className="h-4 w-4" aria-hidden="true" />
        <span>{label}</span>
        <ChevronDown
          className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close"
            className="fixed inset-0 z-10 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div
            id={id}
            role="dialog"
            aria-label={title ?? label}
            className="panel absolute right-0 top-[52px] z-20 w-[min(440px,calc(100vw-2rem))] p-5 shadow-raised"
          >
            {title && <h3 className="section-title mb-2">{title}</h3>}
            <div className="space-y-3 text-sm leading-relaxed text-ink-muted">{children}</div>
          </div>
        </>
      )}
    </div>
  );
};

/** Accessible modal dialog. Closes on Escape and backdrop click. */
export const Modal: React.FC<{
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
  width?: string;
}> = ({ title, description, onClose, children, width = 'max-w-xl' }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close dialog"
        className="absolute inset-0 cursor-default bg-black/70"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`panel relative flex max-h-[calc(100vh-2rem)] w-full ${width} flex-col shadow-raised`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div className="min-w-0">
            <h2 className="panel-title">{title}</h2>
            {description && <p className="meta-text mt-1">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-icon -mr-2 -mt-1" aria-label="Close">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
};

/** Copy-to-clipboard icon button for hashes and ids. */
export const CopyButton: React.FC<{ value: string; label?: string }> = ({ value, label = 'Copy' }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      title={copied ? 'Copied' : `${label}: ${value}`}
      aria-label={copied ? 'Copied' : label}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
    >
      {copied ? (
        <Check className="h-4 w-4 text-status-good" aria-hidden="true" />
      ) : (
        <Copy className="h-4 w-4" aria-hidden="true" />
      )}
    </button>
  );
};

/** Slim one-line alert strip. `tone` is a status tone; the text carries the meaning. */
export const AlertStrip: React.FC<{
  tone: 'good' | 'warn' | 'bad' | 'neutral';
  icon?: React.ReactNode;
  children: React.ReactNode;
  action?: React.ReactNode;
}> = ({ tone, icon, children, action }) => {
  const toneClass = {
    good: 'border-status-good/40 bg-status-good-soft',
    warn: 'border-status-warn/40 bg-status-warn-soft',
    bad: 'border-status-bad/40 bg-status-bad-soft',
    neutral: 'border-line bg-surface',
  }[tone];
  const iconClass = {
    good: 'text-status-good',
    warn: 'text-status-warn',
    bad: 'text-status-bad',
    neutral: 'text-ink-muted',
  }[tone];
  return (
    <div
      role={tone === 'bad' ? 'alert' : 'status'}
      className={`flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${toneClass}`}
    >
      <div className="flex min-w-0 items-start gap-3 sm:items-center">
        {icon && <span className={`mt-0.5 shrink-0 sm:mt-0 ${iconClass}`}>{icon}</span>}
        <div className="min-w-0 text-sm text-ink">{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
};

/** Small labelled metric used inside panels. */
export const Stat: React.FC<{
  label: string;
  value: React.ReactNode;
  unit?: string;
  hint?: string;
}> = ({ label, value, unit, hint }) => (
  <div className="min-w-0">
    <div className="eyebrow mb-2">{label}</div>
    <div className="flex items-baseline gap-2">
      <span className="stat-value">{value}</span>
      {unit && <span className="stat-unit">{unit}</span>}
    </div>
    {hint && <p className="meta-text mt-1">{hint}</p>}
  </div>
);

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, RefreshCw, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { agentOpsApi, auditApi, usersApi } from '../services/api';
import { AuditEvent } from '../types';
import { useAuth } from '../context/AuthContext';
import {
  PageContainer,
  PageHeader,
  Section,
  StatusPill,
  LoadingState,
  EmptyState,
  ErrorState,
  AboutPopover,
  Modal,
  CopyButton,
  AlertStrip,
} from '../components/ui';
import type { StatusTone } from '../components/ui';
import { humanize, formatDateTime, shortHash, errorMessage } from '../lib/format';

/* ---------------------------------------------------------------------------
 * Types local to this page.
 * ------------------------------------------------------------------------- */

interface InvalidEvent {
  id?: string;
  event_type?: string;
  entity_type?: string;
  entity_id?: string;
  index?: number;
  stored_hash?: string;
  recomputed_hash?: string;
  stored_previous_hash?: string;
  expected_previous_hash?: string;
}

interface ChainVerification {
  verified: boolean;
  events_checked: number;
  /** The server reports the offending event as an object; older builds sent an id. */
  first_invalid_event?: InvalidEvent | string | number | null;
  tampering_detected?: boolean;
  algorithm?: string;
  genesis_hash?: string;
  head_hash?: string;
  link_formula?: string;
  message?: string;
}

interface DirectoryUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
}

interface ActorDisplay {
  name: string;
  /** Secondary line: role, or the short id when the name is unknown. */
  detail?: string;
  /** Full id shown on hover when only a short id is visible. */
  detailTitle?: string;
  detailMono?: boolean;
}

/** How an event reads in the list: one sentence, an optional note, a status. */
interface EventSummary {
  action: React.ReactNode;
  note?: string;
  tone?: StatusTone;
  label?: string;
}

const UUID_LIKE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** Filter groups. Event types not listed here fall under "Other". */
const FILTERS: { value: string; label: string; types?: string[] }[] = [
  { value: 'all', label: 'All events' },
  { value: 'decisions', label: 'Approval decisions', types: ['human_approval_decision'] },
  { value: 'feedback', label: 'Recommendation feedback', types: ['recommendation_feedback'] },
  { value: 'agents', label: 'Agent stops and resets', types: ['circuit_breaker_tripped', 'circuit_breaker_reset'] },
  { value: 'other', label: 'Other events' },
];
const GROUPED_TYPES = new Set(FILTERS.flatMap((f) => f.types ?? []));

/* ---------------------------------------------------------------------------
 * Small presentational helpers.
 * ------------------------------------------------------------------------- */

const HashCell: React.FC<{ value: string; label: string }> = ({ value, label }) => (
  <div className="flex items-center gap-1">
    <span className="font-mono text-sm text-ink-muted" title={value}>
      {shortHash(value, 10)}
    </span>
    {value && <CopyButton value={value} label={`Copy ${label}`} />}
  </div>
);

const DetailRow: React.FC<{ term: string; children: React.ReactNode }> = ({ term, children }) => (
  <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[140px_minmax(0,1fr)] sm:gap-4">
    <dt className="text-sm font-medium text-ink-faint">{term}</dt>
    <dd className="min-w-0 text-sm text-ink">{children}</dd>
  </div>
);

const HashLine: React.FC<{ label: string; value?: string }> = ({ label, value }) =>
  value ? (
    <div>
      <div className="meta-text mb-1.5">{label}</div>
      <div className="flex flex-wrap items-center gap-2">
        <code
          className="break-all rounded-lg border border-line bg-surface-sunken px-3 py-1.5 font-mono text-sm text-ink"
          title={value}
        >
          {shortHash(value, 32)}
        </code>
        <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} />
      </div>
    </div>
  ) : null;

function dayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown date';
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

const Mono: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="font-mono text-ink">{children}</span>
);

/* ---------------------------------------------------------------------------
 * Page.
 * ------------------------------------------------------------------------- */

export const AuditPage: React.FC = () => {
  const { user } = useAuth();

  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [agentNames, setAgentNames] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [verificationResult, setVerificationResult] = useState<ChainVerification | null>(null);
  const [verifiedAt, setVerifiedAt] = useState<Date | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [showChainDetail, setShowChainDetail] = useState(false);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [showHashes, setShowHashes] = useState(false);

  const [selectedEvent, setSelectedEvent] = useState<AuditEvent | null>(null);

  const loadAuditEvents = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    const [eventsRes, usersRes, agentsRes] = await Promise.allSettled([
      auditApi.listEvents(200),
      usersApi.list(),
      agentOpsApi.listCircuitBreakers(),
    ]);
    if (eventsRes.status === 'fulfilled') {
      setEvents(Array.isArray(eventsRes.value) ? eventsRes.value : []);
    } else {
      setLoadError(errorMessage(eventsRes.reason, 'Could not load audit events.'));
    }
    // The user directory and agent names only improve labels; fall back silently.
    if (usersRes.status === 'fulfilled' && Array.isArray(usersRes.value)) {
      setDirectory(usersRes.value);
    }
    if (agentsRes.status === 'fulfilled' && Array.isArray(agentsRes.value)) {
      setAgentNames(Object.fromEntries(agentsRes.value.map((a) => [a.agent_id, a.agent_name])));
    }
    setIsLoading(false);
  }, []);

  useEffect(() => {
    loadAuditEvents();
  }, [loadAuditEvents]);

  const handleVerifyChain = async () => {
    setIsVerifying(true);
    setVerifyError(null);
    try {
      const res = await auditApi.verifyChain();
      setVerificationResult(res);
      setVerifiedAt(new Date());
    } catch (err) {
      setVerificationResult(null);
      setVerifyError(errorMessage(err, 'Could not verify the audit chain.'));
    } finally {
      setIsVerifying(false);
    }
  };

  const usersById = useMemo(() => {
    const map = new Map<string, DirectoryUser>();
    directory.forEach((u) => map.set(u.id, u));
    return map;
  }, [directory]);

  const describeActor = useCallback(
    (actor: string): ActorDisplay => {
      if (!actor) return { name: 'Unknown' };
      const known = usersById.get(actor);
      if (known) return { name: known.full_name || known.email, detail: humanize(known.role) };
      if (user && actor === user.id) return { name: user.full_name, detail: humanize(user.role) };
      if (!UUID_LIKE.test(actor)) return { name: humanize(actor) };
      return {
        name: 'Unknown user',
        detail: shortHash(actor, 8),
        detailTitle: actor,
        detailMono: true,
      };
    },
    [usersById, user],
  );

  const agentLabel = useCallback(
    (id: string | undefined) => (id ? agentNames[id] || humanize(id) : 'an agent'),
    [agentNames],
  );

  /** Turns an event into a sentence. Unknown types fall back to their humanized name. */
  const summarize = useCallback(
    (e: AuditEvent): EventSummary => {
      const p = e.payload ?? {};
      switch (e.event_type) {
        case 'human_approval_decision': {
          const decision = String(p.decision ?? 'decided');
          const verb =
            decision === 'approved' || decision === 'rejected'
              ? decision
              : `marked as ${humanize(decision).toLowerCase()}`;
          const incident = p.incident_id as string | undefined;
          return {
            action: (
              <>
                {verb} recommendation <Mono>{e.entity_id}</Mono>
                {incident && (
                  <>
                    {' '}for{' '}
                    <Link to={`/incidents/${incident}`} className="link font-mono" onClick={(ev) => ev.stopPropagation()}>
                      {incident}
                    </Link>
                  </>
                )}
              </>
            ),
            note: (p.comment as string) || undefined,
            tone: decision === 'approved' ? 'good' : decision === 'rejected' ? 'bad' : 'neutral',
            label: humanize(decision),
          };
        }
        case 'recommendation_feedback': {
          const rating = p.rating ? humanize(String(p.rating)).toLowerCase() : null;
          return {
            action: (
              <>
                rated recommendation <Mono>{e.entity_id}</Mono>
                {rating ? ` as ${rating}` : ''}
              </>
            ),
            note: (p.notes as string) || (p.corrections as string) || undefined,
            tone: p.was_useful === false ? 'warn' : 'neutral',
            label: 'Feedback',
          };
        }
        case 'circuit_breaker_tripped':
          return {
            action: <>stopped {agentLabel(e.entity_id)}</>,
            note: (p.reason as string) || undefined,
            tone: 'bad',
            label: 'Stopped',
          };
        case 'circuit_breaker_reset':
          return {
            action: <>reset {agentLabel(e.entity_id)}</>,
            tone: 'good',
            label: 'Reset',
          };
        default:
          return {
            action: (
              <>
                {humanize(e.event_type).toLowerCase()}
                {(e.entity_type || e.entity_id) && (
                  <>
                    {' '}on {humanize(e.entity_type).toLowerCase()} {e.entity_id && <Mono>{shortHash(e.entity_id, 16)}</Mono>}
                  </>
                )}
              </>
            ),
          };
      }
    },
    [agentLabel],
  );

  /* ----- Filtering and grouping ------------------------------------------ */

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: events.length, other: 0 };
    FILTERS.forEach((f) => {
      if (f.types) c[f.value] = events.filter((e) => f.types!.includes(e.event_type)).length;
    });
    c.other = events.filter((e) => !GROUPED_TYPES.has(e.event_type)).length;
    return c;
  }, [events]);

  const visible = useMemo(() => {
    const group = FILTERS.find((f) => f.value === filter);
    const q = search.trim().toLowerCase();
    return events.filter((e) => {
      if (group?.types && !group.types.includes(e.event_type)) return false;
      if (filter === 'other' && GROUPED_TYPES.has(e.event_type)) return false;
      if (!q) return true;
      const actor = describeActor(e.actor);
      const haystack = [
        actor.name,
        actor.detail,
        humanize(e.event_type),
        e.entity_type,
        e.entity_id,
        agentNames[e.entity_id],
        e.event_hash,
        JSON.stringify(e.payload ?? {}),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [events, filter, search, describeActor, agentNames]);

  const days = useMemo(() => {
    const groups: { label: string; events: AuditEvent[] }[] = [];
    visible.forEach((e) => {
      const label = dayLabel(e.created_at);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.events.push(e);
      else groups.push({ label, events: [e] });
    });
    return groups;
  }, [visible]);

  /* ----- Verification result ---------------------------------------------- */

  const verifyButton = (
    <button type="button" onClick={handleVerifyChain} disabled={isVerifying} className="btn btn-primary gap-2">
      {isVerifying ? (
        <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
      )}
      <span>{isVerifying ? 'Verifying…' : 'Verify chain'}</span>
    </button>
  );

  const hasChainDetail = Boolean(
    verificationResult && (verificationResult.genesis_hash || verificationResult.link_formula || verificationResult.head_hash),
  );
  const detailToggle = hasChainDetail ? (
    <button type="button" className="btn btn-ghost" onClick={() => setShowChainDetail((v) => !v)} aria-expanded={showChainDetail}>
      {showChainDetail ? 'Hide details' : 'How this is checked'}
    </button>
  ) : undefined;
  const checkedAt = verifiedAt
    ? ` Checked at ${verifiedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.`
    : '';

  let strip: React.ReactNode;
  if (verifyError) {
    strip = (
      <AlertStrip tone="bad" icon={<ShieldAlert className="h-5 w-5" />}>
        <span className="font-semibold">Verification could not run.</span>{' '}
        <span className="text-ink-muted">{verifyError}</span>
      </AlertStrip>
    );
  } else if (!verificationResult) {
    strip = (
      <AlertStrip tone="neutral" icon={<ShieldCheck className="h-5 w-5" />}>
        <span className="font-semibold">Not checked yet.</span>{' '}
        <span className="text-ink-muted">
          Press Verify chain to recompute every hash from the first event to the latest and confirm nothing was
          changed or removed.
        </span>
      </AlertStrip>
    );
  } else if (verificationResult.verified) {
    strip = (
      <AlertStrip tone="good" icon={<ShieldCheck className="h-5 w-5" />} action={detailToggle}>
        <span className="font-semibold">No tampering found.</span>{' '}
        <span className="text-ink-muted">
          All {verificationResult.events_checked} event{verificationResult.events_checked === 1 ? '' : 's'} match their
          hashes.{checkedAt}
        </span>
      </AlertStrip>
    );
  } else {
    const rawInvalid = verificationResult.first_invalid_event;
    const hasFirstInvalid = rawInvalid !== null && rawInvalid !== undefined && rawInvalid !== '';
    const invalid = typeof rawInvalid === 'object' ? (rawInvalid as InvalidEvent) : null;
    const invalidLabel = invalid
      ? `${invalid.event_type ? humanize(invalid.event_type) : 'Event'}${invalid.entity_id ? ` ${invalid.entity_type === 'agent' ? agentLabel(invalid.entity_id) : invalid.entity_id}` : ''}`
      : hasFirstInvalid
        ? String(rawInvalid)
        : '';
    strip = (
      <AlertStrip tone="bad" icon={<ShieldAlert className="h-5 w-5" />} action={detailToggle}>
        <span className="font-semibold">Tampering detected.</span>{' '}
        <span className="text-ink-muted">
          {hasFirstInvalid ? (
            <>
              The first event that no longer matches is <span className="font-mono text-ink">{invalidLabel}</span>.
            </>
          ) : (
            <>The server did not report which event failed.</>
          )}{' '}
          {verificationResult.events_checked} event{verificationResult.events_checked === 1 ? '' : 's'} in the chain.
          {checkedAt}
        </span>
      </AlertStrip>
    );
  }

  const chainDetail =
    showChainDetail && verificationResult && hasChainDetail ? (
      <div className="panel-flat grid gap-5 px-5 py-4 lg:grid-cols-2">
        <p className="text-sm leading-relaxed text-ink-muted lg:col-span-2">
          Every event stores the hash of the event before it, so the trail is a chain rather than a list. Editing any
          event changes its own hash and breaks every link after it. Verification recomputes the hashes from the first
          event to the latest and compares them.
          {verificationResult.algorithm && <> Algorithm: {verificationResult.algorithm}.</>}
        </p>
        {verificationResult.link_formula && (
          <div className="lg:col-span-2">
            <div className="meta-text mb-1.5">Link formula</div>
            <code className="block break-words rounded-lg border border-line bg-surface-sunken px-3 py-2 font-mono text-sm text-ink">
              {verificationResult.link_formula}
            </code>
          </div>
        )}
        <HashLine label="Genesis hash (the first event links to this)" value={verificationResult.genesis_hash} />
        <HashLine label="Head hash (latest event)" value={verificationResult.head_hash} />
      </div>
    ) : null;

  /* ----- Events body ------------------------------------------------------ */

  let eventsBody: React.ReactNode;
  if (isLoading) {
    eventsBody = <LoadingState label="Loading audit events…" />;
  } else if (loadError) {
    eventsBody = (
      <div className="p-5">
        <ErrorState
          title="Could not load audit events"
          reason={loadError}
          action={
            <button type="button" className="btn btn-secondary" onClick={loadAuditEvents}>
              Try again
            </button>
          }
        />
      </div>
    );
  } else if (events.length === 0) {
    eventsBody = (
      <div className="p-5">
        <EmptyState
          title="No audit events yet"
          description="Events are written when someone records a decision in Approvals, gives feedback on a recommendation, or stops or resets an agent in AgentOps."
          action={
            <button type="button" className="btn btn-secondary gap-2" onClick={loadAuditEvents}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Refresh</span>
            </button>
          }
        />
      </div>
    );
  } else if (visible.length === 0) {
    eventsBody = (
      <div className="p-5">
        <EmptyState
          title="No events match"
          description="Nothing in the latest events matches this search and filter. Clear them to see every event."
          action={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setSearch('');
                setFilter('all');
              }}
            >
              Clear search and filter
            </button>
          }
        />
      </div>
    );
  } else {
    eventsBody = (
      <div className="table-scroll max-h-[calc(100vh-300px)] min-h-[360px]">
        <table className="data-table min-w-[760px]">
          <thead>
            <tr>
              <th scope="col" className="w-[96px]">Time</th>
              <th scope="col">What happened</th>
              {showHashes && <th scope="col">Previous hash</th>}
              <th scope="col">{showHashes ? 'Event hash' : <span className="sr-only">Status</span>}</th>
              <th scope="col" className="w-[56px]">
                <span className="sr-only">Details</span>
              </th>
            </tr>
          </thead>
          {days.map((day) => (
            <tbody key={day.label}>
              <tr>
                <th
                  scope="rowgroup"
                  colSpan={showHashes ? 5 : 4}
                  className="bg-surface-sunken text-left text-sm font-semibold text-ink-muted"
                  style={{ textTransform: 'none', letterSpacing: 'normal' }}
                >
                  {day.label} · {day.events.length} {day.events.length === 1 ? 'event' : 'events'}
                </th>
              </tr>
              {day.events.map((e) => {
                const actor = describeActor(e.actor);
                const s = summarize(e);
                return (
                  <tr
                    key={e.id}
                    className="cursor-pointer"
                    onClick={() => setSelectedEvent(e)}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        setSelectedEvent(e);
                      }
                    }}
                    tabIndex={0}
                    aria-label={`Open details for ${humanize(e.event_type)} at ${formatDateTime(e.created_at)}`}
                  >
                    <td className="whitespace-nowrap align-top font-mono text-sm tabular-nums text-ink-muted" title={formatDateTime(e.created_at)}>
                      {timeLabel(e.created_at)}
                    </td>
                    <td className="max-w-[640px] align-top">
                      <div className="text-base leading-relaxed text-ink-muted">
                        <span className="font-semibold text-ink" title={e.actor}>
                          {actor.name}
                        </span>
                        {actor.detail && (
                          <span className={`text-sm text-ink-faint ${actor.detailMono ? 'font-mono' : ''}`} title={actor.detailTitle}>
                            {' '}({actor.detail})
                          </span>
                        )}{' '}
                        {s.action}
                      </div>
                      {s.note && <div className="mt-0.5 truncate text-sm text-ink-faint" title={s.note}>“{s.note}”</div>}
                    </td>
                    {showHashes && (
                      <td className="align-top" onClick={(ev) => ev.stopPropagation()}>
                        <HashCell value={e.previous_hash} label="previous hash" />
                      </td>
                    )}
                    <td className="align-top" onClick={showHashes ? (ev) => ev.stopPropagation() : undefined}>
                      {showHashes ? (
                        <HashCell value={e.event_hash} label="event hash" />
                      ) : (
                        s.label && <StatusPill tone={s.tone ?? 'neutral'} label={s.label} />
                      )}
                    </td>
                    <td className="align-top text-right">
                      <ChevronRight className="ml-auto h-5 w-5 text-ink-faint" aria-hidden="true" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    );
  }

  const selectedActor = selectedEvent ? describeActor(selectedEvent.actor) : null;
  const selectedSummary = selectedEvent ? summarize(selectedEvent) : null;
  const searchActive = search.trim() !== '' || filter !== 'all';

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Governance"
        title="Audit trail"
        description="Every approval decision, piece of feedback and agent stop, in a record that shows if anything was changed."
        actions={
          <>
            {verifyButton}
            <AboutPopover title="How the audit trail works">
              <p>
                Each event's hash is computed from the previous event's hash and the event itself, so editing or
                deleting any past event breaks every hash after it.
              </p>
              <pre className="panel-flat overflow-x-auto px-3 py-2 font-mono text-sm text-ink">
                H[i] = SHA256(H[i-1] || CanonicalJSON(Event[i]))
              </pre>
              <p>Algorithm: SHA-256. The first event links to a hash of all zeros.</p>
              <p>
                This page shows the latest 200 events. Verifying the chain checks every stored event, not only the
                ones listed here. Turn on "Show hashes" to see each event's links.
              </p>
            </AboutPopover>
          </>
        }
      />

      {strip}
      {chainDetail}

      <Section
        title="Events"
        description={
          isLoading || loadError || events.length === 0
            ? 'Newest first. Select an event to see its full record.'
            : searchActive
              ? `${visible.length} of ${events.length} events match. Newest first.`
              : `Latest ${events.length} events, newest first. Select an event to see its full record.`
        }
        bodyClassName="p-0"
      >
        {events.length > 0 && !loadError && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line pb-4">
              <div className="relative min-w-[240px] flex-1 sm:max-w-[360px]">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  className="field"
                  style={{ paddingLeft: '2.25rem' }}
                  placeholder="Search people, IDs, notes"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search events"
                />
              </div>
              <select
                className="field min-w-[240px]"
                style={{ width: 'auto' }}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                aria-label="Filter by event type"
              >
                {FILTERS.filter((f) => f.value === 'all' || counts[f.value] > 0).map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label} ({counts[f.value] ?? 0})
                  </option>
                ))}
              </select>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--color-accent)]"
                  checked={showHashes}
                  onChange={(e) => setShowHashes(e.target.checked)}
                />
                Show hashes
              </label>
            </div>
        )}
        {eventsBody}
      </Section>

      {selectedEvent && selectedActor && selectedSummary && (
        <Modal
          title="Event details"
          description={humanize(selectedEvent.event_type)}
          onClose={() => setSelectedEvent(null)}
          width="max-w-2xl"
        >
          <p className="mb-2 text-base leading-relaxed text-ink-muted">
            <span className="font-semibold text-ink">{selectedActor.name}</span> {selectedSummary.action}
            {selectedSummary.note && <span className="mt-1 block text-sm text-ink-faint">“{selectedSummary.note}”</span>}
          </p>
          <dl className="divide-y divide-line">
            <DetailRow term="Event ID">
              <span className="break-all font-mono">{selectedEvent.id}</span>
            </DetailRow>
            <DetailRow term="Date and time">{formatDateTime(selectedEvent.created_at)}</DetailRow>
            <DetailRow term="Actor">
              <div>
                {selectedActor.name}
                {selectedActor.detail && !selectedActor.detailMono && (
                  <span className="text-ink-faint"> · {selectedActor.detail}</span>
                )}
              </div>
              <div className="break-all font-mono text-ink-faint">{selectedEvent.actor}</div>
            </DetailRow>
            <DetailRow term="Entity">
              {humanize(selectedEvent.entity_type) || '—'}{' '}
              {selectedEvent.entity_id && (
                <span className="break-all font-mono text-ink-muted">{selectedEvent.entity_id}</span>
              )}
            </DetailRow>
            <DetailRow term="Previous hash">
              <div className="flex items-start gap-1">
                <span className="break-all font-mono text-ink-muted">{selectedEvent.previous_hash || '—'}</span>
                {selectedEvent.previous_hash && (
                  <CopyButton value={selectedEvent.previous_hash} label="Copy previous hash" />
                )}
              </div>
            </DetailRow>
            <DetailRow term="Event hash">
              <div className="flex items-start gap-1">
                <span className="break-all font-mono text-ink">{selectedEvent.event_hash || '—'}</span>
                {selectedEvent.event_hash && <CopyButton value={selectedEvent.event_hash} label="Copy event hash" />}
              </div>
            </DetailRow>
          </dl>

          <h3 className="section-title mb-2 mt-5">Payload</h3>
          <pre className="panel-flat max-h-80 overflow-auto p-4 font-mono text-sm text-ink-muted">
            {JSON.stringify(selectedEvent.payload ?? {}, null, 2)}
          </pre>
        </Modal>
      )}
    </PageContainer>
  );
};

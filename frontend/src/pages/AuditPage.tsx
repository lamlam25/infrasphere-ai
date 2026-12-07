import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { auditApi, usersApi } from '../services/api';
import { AuditEvent } from '../types';
import { useAuth } from '../context/AuthContext';
import {
  PageContainer,
  PageHeader,
  Section,
  LoadingState,
  EmptyState,
  ErrorState,
  AboutPopover,
  Modal,
  CopyButton,
  AlertStrip,
} from '../components/ui';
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

const UUID_LIKE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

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

/* ---------------------------------------------------------------------------
 * Page.
 * ------------------------------------------------------------------------- */

export const AuditPage: React.FC = () => {
  const { user } = useAuth();

  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [directory, setDirectory] = useState<DirectoryUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [verificationResult, setVerificationResult] = useState<ChainVerification | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const [selectedEvent, setSelectedEvent] = useState<AuditEvent | null>(null);

  const loadAuditEvents = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    const [eventsRes, usersRes] = await Promise.allSettled([
      auditApi.listEvents(200),
      usersApi.list(),
    ]);
    if (eventsRes.status === 'fulfilled') {
      setEvents(Array.isArray(eventsRes.value) ? eventsRes.value : []);
    } else {
      setLoadError(errorMessage(eventsRes.reason, 'Could not load audit events.'));
    }
    // The user directory only improves actor names; fall back silently if it fails.
    if (usersRes.status === 'fulfilled' && Array.isArray(usersRes.value)) {
      setDirectory(usersRes.value);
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

  /* ----- Verification strip ------------------------------------------------ */

  const verifyButton = (
    <button
      type="button"
      onClick={handleVerifyChain}
      disabled={isVerifying}
      className="btn btn-primary gap-2"
    >
      {isVerifying ? (
        <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
      )}
      <span>{isVerifying ? 'Verifying…' : 'Verify chain'}</span>
    </button>
  );

  let strip: React.ReactNode;
  if (verifyError) {
    strip = (
      <AlertStrip tone="bad" icon={<ShieldAlert className="h-5 w-5" />} action={verifyButton}>
        <span className="font-semibold">Verification could not run.</span>{' '}
        <span className="text-ink-muted">{verifyError}</span>
      </AlertStrip>
    );
  } else if (!verificationResult) {
    strip = (
      <AlertStrip tone="neutral" icon={<ShieldCheck className="h-5 w-5" />} action={verifyButton}>
        <span className="font-semibold">Chain not verified in this session.</span>{' '}
        <span className="text-ink-muted">
          Verify to recompute every hash from the first event to the latest.
        </span>
      </AlertStrip>
    );
  } else if (verificationResult.verified) {
    strip = (
      <AlertStrip tone="good" icon={<ShieldCheck className="h-5 w-5" />} action={verifyButton}>
        <span className="font-semibold">Chain intact</span>
        <span className="text-ink-muted">
          {' '}
          — {verificationResult.events_checked} event
          {verificationResult.events_checked === 1 ? '' : 's'} checked from the first event to the
          latest.
          {verificationResult.algorithm && <> Algorithm: {verificationResult.algorithm}.</>}
        </span>
      </AlertStrip>
    );
  } else {
    const rawInvalid = verificationResult.first_invalid_event;
    const hasFirstInvalid =
      rawInvalid !== null && rawInvalid !== undefined && rawInvalid !== '';
    const invalid =
      typeof rawInvalid === 'object' ? (rawInvalid as InvalidEvent) : null;
    const invalidLabel = invalid
      ? `${invalid.event_type ? humanize(invalid.event_type) : 'Event'}${
          invalid.entity_id ? ` ${invalid.entity_id}` : ''
        }`
      : hasFirstInvalid
        ? String(rawInvalid)
        : '';
    strip = (
      <AlertStrip tone="bad" icon={<ShieldAlert className="h-5 w-5" />} action={verifyButton}>
        <span className="font-semibold">Tampering detected</span>
        <span className="text-ink-muted">
          {hasFirstInvalid ? (
            <>
              {' '}
              — first invalid event: <span className="font-mono text-ink">{invalidLabel}</span>.
            </>
          ) : (
            <> — the server did not report which event failed.</>
          )}{' '}
          {verificationResult.events_checked} event
          {verificationResult.events_checked === 1 ? '' : 's'} in the chain.
          {verificationResult.algorithm && <> Algorithm: {verificationResult.algorithm}.</>}
        </span>
      </AlertStrip>
    );
  }

  /* ----- How the chain is verified ---------------------------------------- */

  const chainDetail =
    verificationResult && (verificationResult.genesis_hash || verificationResult.link_formula) ? (
      <div className="panel-flat space-y-4 px-5 py-4">
        <div>
          <div className="eyebrow mb-2">How this is verified</div>
          <p className="text-sm leading-relaxed text-ink-muted">
            Every event stores the hash of the event before it, so the trail is a chain rather
            than a list. Each hash covers the previous hash plus the event content, which means
            editing any event changes its own hash and breaks every link after it. Verification
            recomputes the hashes from the first event to the latest and compares them, so an
            altered or removed event is detected.
          </p>
        </div>

        {verificationResult.link_formula && (
          <div>
            <div className="meta-text mb-1.5">Link formula</div>
            <code className="block break-words rounded-lg border border-line bg-surface-sunken px-3 py-2 font-mono text-sm text-ink">
              {verificationResult.link_formula}
            </code>
          </div>
        )}

        {verificationResult.genesis_hash && (
          <div>
            <div className="meta-text mb-1.5">Genesis hash (first event links to this)</div>
            <div className="flex flex-wrap items-center gap-2">
              <code
                className="break-all rounded-lg border border-line bg-surface-sunken px-3 py-1.5 font-mono text-sm text-ink"
                title={verificationResult.genesis_hash}
              >
                {shortHash(verificationResult.genesis_hash, 32)}
              </code>
              <CopyButton value={verificationResult.genesis_hash} label="Copy genesis hash" />
            </div>
          </div>
        )}

        {verificationResult.head_hash && (
          <div>
            <div className="meta-text mb-1.5">Head hash (latest event)</div>
            <div className="flex flex-wrap items-center gap-2">
              <code
                className="break-all rounded-lg border border-line bg-surface-sunken px-3 py-1.5 font-mono text-sm text-ink"
                title={verificationResult.head_hash}
              >
                {shortHash(verificationResult.head_hash, 32)}
              </code>
              <CopyButton value={verificationResult.head_hash} label="Copy head hash" />
            </div>
          </div>
        )}
      </div>
    ) : null;

  /* ----- Events section body ---------------------------------------------- */

  let eventsBody: React.ReactNode;
  if (isLoading) {
    eventsBody = <LoadingState label="Loading audit events…" />;
  } else if (loadError) {
    eventsBody = (
      <ErrorState
        title="Could not load audit events"
        reason={loadError}
        action={
          <button type="button" className="btn btn-secondary" onClick={loadAuditEvents}>
            Try again
          </button>
        }
      />
    );
  } else if (events.length === 0) {
    eventsBody = (
      <EmptyState
        title="No audit events yet"
        description="Events are written when someone inspects a prompt in SecureAI, records a decision in Approvals, or changes a circuit breaker."
        action={
          <button type="button" className="btn btn-secondary gap-2" onClick={loadAuditEvents}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        }
      />
    );
  } else {
    eventsBody = (
      <div className="table-scroll max-h-[calc(100vh-320px)] min-h-[360px]">
        <table className="data-table data-table-roomy min-w-[900px]">
          <thead>
            <tr>
              <th scope="col">Date and time</th>
              <th scope="col">Actor</th>
              <th scope="col">Event type</th>
              <th scope="col">Previous hash</th>
              <th scope="col">Event hash</th>
              <th scope="col" className="text-right">
                <span className="sr-only">Payload</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => {
              const actor = describeActor(e.actor);
              return (
                <tr key={e.id}>
                  <td className="whitespace-nowrap text-sm text-ink-muted">
                    {formatDateTime(e.created_at)}
                  </td>
                  <td className="max-w-[220px]">
                    <div className="truncate font-medium text-ink" title={e.actor}>
                      {actor.name}
                    </div>
                    {actor.detail && (
                      <div
                        className={`truncate text-sm text-ink-faint ${actor.detailMono ? 'font-mono' : ''}`}
                        title={actor.detailTitle}
                      >
                        {actor.detail}
                      </div>
                    )}
                  </td>
                  <td className="max-w-[280px]">
                    <div className="font-medium text-ink">{humanize(e.event_type)}</div>
                    {(e.entity_type || e.entity_id) && (
                      <div className="truncate text-sm text-ink-faint" title={e.entity_id}>
                        {humanize(e.entity_type)}{' '}
                        {e.entity_id && <span className="font-mono">{shortHash(e.entity_id, 12)}</span>}
                      </div>
                    )}
                  </td>
                  <td>
                    <HashCell value={e.previous_hash} label="previous hash" />
                  </td>
                  <td>
                    <HashCell value={e.event_hash} label="event hash" />
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedEvent(e)}
                      className="btn btn-secondary gap-2"
                    >
                      <Eye className="h-4 w-4" aria-hidden="true" />
                      <span>Inspect</span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  const selectedActor = selectedEvent ? describeActor(selectedEvent.actor) : null;

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Governance"
        title="Audit trail"
        description="Every security alert, recommendation and human decision, linked by hash so changes can be detected."
        actions={
          <AboutPopover title="How the audit trail works">
            <p>
              Each event's hash is computed from the previous event's hash and the event itself, so
              editing or deleting any past event breaks every hash after it.
            </p>
            <pre className="panel-flat overflow-x-auto px-3 py-2 font-mono text-sm text-ink">
              H[i] = SHA256(H[i-1] || CanonicalJSON(Event[i]))
            </pre>
            <p>Algorithm: SHA-256. The first event links to a hash of all zeros.</p>
            <p>
              This page shows the latest events. Verifying the chain checks every stored event,
              not only the ones listed here.
            </p>
          </AboutPopover>
        }
      />

      {strip}

      {chainDetail}

      <Section
        title="Events"
        description={
          !isLoading && !loadError && events.length > 0
            ? `Latest ${events.length} event${events.length === 1 ? '' : 's'}, newest first`
            : 'Newest first'
        }
      >
        {eventsBody}
      </Section>

      {selectedEvent && selectedActor && (
        <Modal
          title="Event details"
          description={humanize(selectedEvent.event_type)}
          onClose={() => setSelectedEvent(null)}
          width="max-w-2xl"
        >
          <dl className="divide-y divide-line">
            <DetailRow term="Event ID">
              <span className="break-all font-mono">{selectedEvent.id}</span>
            </DetailRow>
            <DetailRow term="Date and time">{formatDateTime(selectedEvent.created_at)}</DetailRow>
            <DetailRow term="Actor">
              <div>{selectedActor.name}</div>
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
                <span className="break-all font-mono text-ink-muted">
                  {selectedEvent.previous_hash || '—'}
                </span>
                {selectedEvent.previous_hash && (
                  <CopyButton value={selectedEvent.previous_hash} label="Copy previous hash" />
                )}
              </div>
            </DetailRow>
            <DetailRow term="Event hash">
              <div className="flex items-start gap-1">
                <span className="break-all font-mono text-ink">{selectedEvent.event_hash || '—'}</span>
                {selectedEvent.event_hash && (
                  <CopyButton value={selectedEvent.event_hash} label="Copy event hash" />
                )}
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

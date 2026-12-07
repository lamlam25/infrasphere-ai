import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle, RotateCcw, ThumbsDown, ThumbsUp, XCircle } from 'lucide-react';
import { approvalsApi } from '../services/api';
import { Approval } from '../types';
import { useAuth } from '../context/AuthContext';
import {
  AboutPopover,
  AlertStrip,
  CopyButton,
  EmptyState,
  ErrorState,
  LoadingState,
  Meter,
  PageContainer,
  PageHeader,
  StatusPill,
} from '../components/ui';
import {
  approvalStatusTone,
  errorMessage,
  formatDateTime,
  humanize,
  severityTone,
  shortHash,
} from '../lib/format';

/* ---------------------------------------------------------------------------
 * Helpers — presentation only.
 * ------------------------------------------------------------------------- */

type Decision = 'approved' | 'rejected' | 'needs_revision';

interface DecisionOutcome {
  status?: string;
  audit_hash?: string;
  [key: string]: unknown;
}

interface ActionView {
  key: string;
  title: string;
  priority?: string;
  description?: string;
  requiresApproval?: boolean;
}

/** Display order only: pending first, then needs revision, then the rest by newest. */
function sortQueue(list: Approval[]): Approval[] {
  const rank = (s: string) => (s === 'pending' ? 0 : s === 'needs_revision' ? 1 : 2);
  return list.slice().sort((a, b) => {
    const r = rank(a.status) - rank(b.status);
    if (r !== 0) return r;
    const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
    const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
    return tb - ta;
  });
}

/** recommended_actions may be objects or plain strings. */
function toActions(raw: unknown): ActionView[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, i): ActionView | null => {
      if (typeof item === 'string') return item.trim() ? { key: `s-${i}`, title: item } : null;
      if (item && typeof item === 'object') {
        const o = item as Record<string, unknown>;
        const title =
          (typeof o.title === 'string' && o.title) ||
          (typeof o.description === 'string' && o.description) ||
          (typeof o.action_id === 'string' && o.action_id) ||
          '';
        if (!title) return null;
        return {
          key: typeof o.action_id === 'string' ? o.action_id : `o-${i}`,
          title,
          priority: typeof o.priority === 'string' ? o.priority : undefined,
          description:
            typeof o.description === 'string' && o.description !== title ? o.description : undefined,
          requiresApproval: typeof o.requires_approval === 'boolean' ? o.requires_approval : undefined,
        };
      }
      return null;
    })
    .filter((a): a is ActionView => a !== null);
}

function stringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

function priorityTone(p: string | undefined) {
  return severityTone(p);
}

function decisionError(err: unknown): string {
  const status = (err as { response?: { status?: number } })?.response?.status;
  if (status === 403) return 'Only managers and admins can record a decision.';
  return errorMessage(err, 'The decision could not be recorded.');
}

/* ---------------------------------------------------------------------------
 * Page
 * ------------------------------------------------------------------------- */

export const HumanAIPage: React.FC = () => {
  const { user } = useAuth();
  const isAnalyst = user?.role === 'analyst';

  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [comment, setComment] = useState('Ground inspection prioritized as per FFWC telemetry.');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [decisionOutcome, setDecisionOutcome] = useState<DecisionOutcome | null>(null);
  const [decisionErr, setDecisionErr] = useState<string | null>(null);

  const [feedbackSaved, setFeedbackSaved] = useState(false);
  const [feedbackErr, setFeedbackErr] = useState<string | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    },
    [],
  );

  const loadApprovals = useCallback(async (keepId?: string | null) => {
    setLoadError(null);
    try {
      const data = await approvalsApi.list();
      const list: Approval[] = Array.isArray(data) ? data : [];
      setApprovals(list);
      const sorted = sortQueue(list);
      setSelectedId((current) => {
        const want = keepId ?? current;
        if (want && list.some((a) => a.id === want)) return want;
        return sorted.length > 0 ? sorted[0].id : null;
      });
    } catch (err) {
      setLoadError(errorMessage(err, 'Could not load the approvals queue.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals]);

  const queue = useMemo(() => sortQueue(approvals), [approvals]);
  const pendingCount = useMemo(() => approvals.filter((a) => a.status === 'pending').length, [approvals]);
  const selectedApproval = useMemo(
    () => approvals.find((a) => a.id === selectedId) ?? null,
    [approvals, selectedId],
  );

  const selectApproval = (id: string) => {
    setSelectedId(id);
    setDecisionOutcome(null);
    setDecisionErr(null);
    setFeedbackErr(null);
    setFeedbackSaved(false);
  };

  const handleDecision = async (decision: Decision) => {
    if (!selectedApproval) return;
    const id = selectedApproval.id;
    setIsSubmitting(true);
    setDecisionOutcome(null);
    setDecisionErr(null);

    try {
      const res = await approvalsApi.submitDecision(id, decision, comment);
      setDecisionOutcome(res.data);
      await loadApprovals(id);
    } catch (err) {
      setDecisionErr(decisionError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFeedback = async (rating: 'helpful' | 'unhelpful') => {
    if (!selectedApproval) return;
    setFeedbackErr(null);
    try {
      await approvalsApi.submitFeedback(selectedApproval.id, rating, 'Operator approved model recommendation.');
      setFeedbackSaved(true);
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
      feedbackTimer.current = setTimeout(() => setFeedbackSaved(false), 3000);
    } catch (err) {
      setFeedbackSaved(false);
      setFeedbackErr(errorMessage(err, 'Feedback could not be saved.'));
    }
  };

  const rec = selectedApproval?.recommendation ?? {};

  // The cited evidence comes from the recommendation payload stored on the
  // approval record. Nothing is authored in the component. The API returns
  // the list under `evidence`; `evidence_summary` is accepted as an alias so
  // an older payload shape still renders.
  const evidence: string[] = Array.isArray(rec.evidence)
    ? stringList(rec.evidence)
    : Array.isArray(rec.evidence_summary)
      ? stringList(rec.evidence_summary)
      : [];

  const actions = toActions(rec.recommended_actions);
  const caveats = stringList(rec.caveats);
  const missing = stringList(rec.missing_information);
  const limitations = stringList(rec.limitations);
  const hasRiskScore = typeof rec.risk_score === 'number' && Number.isFinite(rec.risk_score);
  const hasRisk = hasRiskScore || !!rec.risk_level || !!rec.priority || !!rec.category;

  /* -- Render ------------------------------------------------------------ */

  const header = (
    <PageHeader
      eyebrow="Governance"
      title="Approvals"
      description="Review AI recommendations and record a human decision."
      actions={
        <AboutPopover title="How approvals work">
          <p>
            The AI agents analyse an incident and propose a plan. A manager or admin reviews the
            evidence and decides whether to approve it, ask for a revision or reject it.
          </p>
          <p>AI agents cannot approve their own recommendations. Analysts can view the queue but cannot decide.</p>
          <p>
            Every decision is written to the audit trail with a SHA-256 hash that links it to the
            previous event, so it can be verified later on the Audit page.
          </p>
        </AboutPopover>
      }
    />
  );

  if (loading) {
    return (
      <PageContainer>
        {header}
        <div className="panel">
          <LoadingState label="Loading approvals…" />
        </div>
      </PageContainer>
    );
  }

  if (loadError && approvals.length === 0) {
    return (
      <PageContainer>
        {header}
        <ErrorState
          title="Could not load the approvals queue"
          reason={loadError}
          action={
            <button type="button" className="btn btn-secondary" onClick={() => { setLoading(true); loadApprovals(); }}>
              Try again
            </button>
          }
        />
      </PageContainer>
    );
  }

  const columnHeight = 'lg:h-[calc(100vh-220px)] lg:min-h-[560px]';

  return (
    <PageContainer>
      {header}

      {loadError && (
        <AlertStrip
          tone="bad"
          action={
            <button type="button" className="btn btn-secondary" onClick={() => loadApprovals()}>
              Try again
            </button>
          }
        >
          Could not refresh the queue: {loadError}
        </AlertStrip>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
        {/* ---------------------------------------------------------------- */}
        {/* Queue                                                            */}
        {/* ---------------------------------------------------------------- */}
        <section className={`panel flex min-h-0 flex-col ${columnHeight}`}>
          <div className="flex items-baseline justify-between gap-3 border-b border-line px-5 py-4">
            <h2 className="panel-title">Queue</h2>
            <span className="meta-text">
              {pendingCount} pending of {approvals.length}
            </span>
          </div>

          {queue.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No recommendations to review"
                description="Recommendations appear here after an incident is analysed."
                action={
                  <Link to="/incidents" className="btn btn-secondary">
                    Go to incidents
                  </Link>
                }
              />
            </div>
          ) : (
            <ul className="max-h-[420px] min-h-0 flex-1 divide-y divide-line overflow-y-auto lg:max-h-none">
              {queue.map((appr) => {
                const isSelected = appr.id === selectedId;
                return (
                  <li key={appr.id}>
                    <button
                      type="button"
                      onClick={() => selectApproval(appr.id)}
                      aria-current={isSelected ? 'true' : undefined}
                      className={`block w-full px-5 py-4 text-left transition-colors hover:bg-surface-raised ${
                        isSelected ? 'list-row-selected' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="truncate font-mono text-sm font-semibold text-ink">{appr.id}</span>
                        <StatusPill tone={approvalStatusTone(appr.status)} label={humanize(appr.status)} />
                      </div>
                      <div className="mt-1.5 text-sm font-medium text-ink-muted">
                        Incident <span className="font-mono">{appr.incident_id}</span>
                      </div>
                      <div className="mt-1 truncate text-sm text-ink">
                        {appr.recommendation?.summary || 'No summary in this recommendation'}
                      </div>
                      <div className="mt-1 text-xs text-ink-faint">{formatDateTime(appr.created_at)}</div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Details                                                          */}
        {/* ---------------------------------------------------------------- */}
        <section className={`panel flex min-h-0 flex-col ${columnHeight}`}>
          {!selectedApproval ? (
            <div className="p-6">
              <EmptyState
                title="Select a recommendation"
                description={
                  queue.length === 0
                    ? 'There is nothing in the queue yet. Analyse an incident to create a recommendation.'
                    : 'Choose an item from the queue to see its summary, evidence and decision options.'
                }
              />
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-6 py-5">
                <div className="min-w-0">
                  <h2 className="panel-title">Recommendation for {selectedApproval.incident_id}</h2>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-sm text-ink-muted">{selectedApproval.id}</span>
                    <StatusPill
                      tone={approvalStatusTone(selectedApproval.status)}
                      label={humanize(selectedApproval.status)}
                    />
                    {selectedApproval.created_at && (
                      <span className="text-sm text-ink-faint">{formatDateTime(selectedApproval.created_at)}</span>
                    )}
                  </div>
                </div>
                <Link
                  to={`/incidents/${selectedApproval.incident_id}`}
                  className="link inline-flex min-h-[44px] items-center gap-1.5 text-sm"
                >
                  <span>View incident</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>

              {/* Body */}
              <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 py-6">
                <div>
                  <div className="eyebrow mb-2">Summary</div>
                  <p className="text-base leading-relaxed text-ink">
                    {rec.summary || 'This recommendation has no summary.'}
                  </p>
                </div>

                {hasRisk && (
                  <div>
                    <div className="eyebrow mb-3">Risk</div>
                    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]">
                      {hasRiskScore && (
                        <div className="min-w-0">
                          <div className="mb-2 flex items-baseline gap-2">
                            <span className="stat-value">{Math.round(rec.risk_score as number)}</span>
                            <span className="stat-unit">/ 100</span>
                          </div>
                          <Meter label="Risk score" value={(rec.risk_score as number) / 100} />
                        </div>
                      )}
                      {rec.risk_level && (
                        <div className="min-w-0">
                          <div className="meta-text mb-1.5">Risk level</div>
                          <StatusPill tone={severityTone(rec.risk_level)} label={humanize(rec.risk_level)} />
                        </div>
                      )}
                      {rec.priority && (
                        <div className="min-w-0">
                          <div className="meta-text mb-1.5">Priority</div>
                          <span className="text-base font-semibold text-ink">{humanize(rec.priority)}</span>
                        </div>
                      )}
                      {rec.category && (
                        <div className="min-w-0">
                          <div className="meta-text mb-1.5">Category</div>
                          <span className="text-base font-semibold text-ink">{humanize(rec.category)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {actions.length > 0 && (
                  <div>
                    <div className="eyebrow mb-3">Recommended actions</div>
                    <ol className="space-y-3">
                      {actions.map((a, i) => (
                        <li key={a.key} className="panel-flat flex gap-3 px-4 py-3">
                          <span className="mt-0.5 w-6 shrink-0 font-mono text-sm font-semibold text-ink-faint">
                            {i + 1}.
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-base font-semibold text-ink">{a.title}</span>
                              {a.priority && (
                                <StatusPill tone={priorityTone(a.priority)} label={`${humanize(a.priority)} priority`} />
                              )}
                              {a.requiresApproval && <span className="tag">Needs approval</span>}
                            </div>
                            {a.description && (
                              <p className="mt-1 text-sm leading-relaxed text-ink-muted">{a.description}</p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                <div>
                  <div className="eyebrow mb-3">Evidence</div>
                  {evidence.length > 0 ? (
                    <ul className="flex flex-wrap gap-2">
                      {evidence.map((e, i) => (
                        <li
                          key={i}
                          className="max-w-full break-words rounded-lg border border-line bg-surface-sunken px-3 py-1.5 font-mono text-sm text-ink-muted"
                        >
                          {e}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="meta-text">This recommendation has no document citations.</p>
                  )}
                </div>

                {[
                  { label: 'Caveats', items: caveats },
                  { label: 'Missing information', items: missing },
                  { label: 'Limitations', items: limitations },
                ]
                  .filter((g) => g.items.length > 0)
                  .map((g) => (
                    <div key={g.label}>
                      <div className="eyebrow mb-2">{g.label}</div>
                      <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink-muted">
                        {g.items.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>

              {/* Decision area */}
              <div className="space-y-4 border-t border-line px-6 py-5">
                {decisionOutcome && (
                  <AlertStrip
                    tone="good"
                    icon={<CheckCircle className="h-5 w-5" aria-hidden="true" />}
                    action={
                      <Link to="/audit" className="link inline-flex min-h-[44px] items-center gap-1.5 text-sm">
                        <span>Verify in Audit trail</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    }
                  >
                    <div className="font-semibold">
                      Decision recorded: {humanize(decisionOutcome.status ?? '') || 'Saved'}
                    </div>
                    {decisionOutcome.audit_hash && (
                      <div className="mt-0.5 flex items-center gap-1 text-ink-muted">
                        <span>Audit hash</span>
                        <code className="font-mono text-ink" title={decisionOutcome.audit_hash}>
                          {shortHash(decisionOutcome.audit_hash, 16)}
                        </code>
                        <CopyButton value={decisionOutcome.audit_hash} label="Copy audit hash" />
                      </div>
                    )}
                  </AlertStrip>
                )}

                {decisionErr && (
                  <AlertStrip tone="bad" icon={<XCircle className="h-5 w-5" aria-hidden="true" />}>
                    <span className="font-semibold">Decision not recorded.</span> {decisionErr}
                  </AlertStrip>
                )}

                <div>
                  <label className="field-label" htmlFor="approval-rationale">
                    Decision rationale
                  </label>
                  <input
                    id="approval-rationale"
                    type="text"
                    className="field"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Why are you approving, revising or rejecting this?"
                  />
                  {isAnalyst && (
                    <p className="meta-text mt-2">
                      Your role can view recommendations. Only managers and admins can record a decision.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleDecision('approved')}
                    disabled={isSubmitting || selectedApproval.status === 'approved'}
                    className="btn btn-primary gap-2"
                  >
                    <CheckCircle className="h-4 w-4" aria-hidden="true" />
                    <span>Approve &amp; dispatch</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDecision('needs_revision')}
                    disabled={isSubmitting}
                    className="btn btn-secondary gap-2"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>Request revision</span>
                  </button>

                  <div className="ml-auto flex items-center gap-3 border-l border-line pl-3">
                    <button
                      type="button"
                      onClick={() => handleDecision('rejected')}
                      disabled={isSubmitting}
                      className="btn gap-2 border border-status-bad/40 bg-transparent text-status-bad hover:bg-status-bad-soft"
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
                  <span className="text-sm text-ink-muted">Was this recommendation helpful?</span>
                  <button
                    type="button"
                    onClick={() => handleFeedback('helpful')}
                    aria-label="Yes, helpful"
                    title="Mark recommendation helpful"
                    className="btn btn-ghost btn-icon"
                  >
                    <ThumbsUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFeedback('unhelpful')}
                    aria-label="No, not helpful"
                    title="Mark recommendation unhelpful"
                    className="btn btn-ghost btn-icon"
                  >
                    <ThumbsDown className="h-4 w-4" aria-hidden="true" />
                  </button>
                  {feedbackSaved && (
                    <span className="text-sm font-medium text-status-good" role="status">
                      Saved
                    </span>
                  )}
                  {feedbackErr && (
                    <span className="text-sm text-status-bad" role="alert">
                      Feedback not saved: {feedbackErr}
                    </span>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </PageContainer>
  );
};

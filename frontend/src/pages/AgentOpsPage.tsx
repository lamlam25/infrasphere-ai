import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronRight, RefreshCw, RotateCcw } from 'lucide-react';
import { agentOpsApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { AgentRun, AgentSpan, CircuitBreaker } from '../types';
import {
  PageContainer,
  PageHeader,
  Section,
  StatusPill,
  LoadingState,
  EmptyState,
  ErrorState,
  AboutPopover,
  AlertStrip,
  CopyButton,
} from '../components/ui';
import type { StatusTone } from '../components/ui';
import { humanize, formatDateTime, runStatusTone, errorMessage } from '../lib/format';

/* ---------------------------------------------------------------------------
 * Display helpers. Presentation only: every value comes from the API.
 * ------------------------------------------------------------------------- */

/** The order the supervisor runs the agents in, so a workflow reads top to bottom. */
const PIPELINE = ['triage_agent', 'knowledge_agent', 'risk_agent', 'workforce_agent', 'response_agent'];

function isStopped(cb: CircuitBreaker): boolean {
  return cb.state === 'open' || cb.state === 'tripped';
}

function breakerState(cb: CircuitBreaker): { tone: StatusTone; label: string } {
  if (isStopped(cb)) return { tone: 'bad', label: 'Stopped' };
  if (cb.state === 'half_open') return { tone: 'warn', label: 'Testing' };
  if (cb.state === 'closed') return { tone: 'good', label: 'Running' };
  return { tone: 'neutral', label: humanize(cb.state) };
}

function limitsSentence(limits: CircuitBreaker['limits'] | undefined): string | null {
  if (!limits) return null;
  const parts = [
    limits.max_steps != null ? `${limits.max_steps} steps` : null,
    limits.max_duration_seconds != null ? `${limits.max_duration_seconds} seconds` : null,
    limits.max_repeated_calls != null ? `${limits.max_repeated_calls} repeated calls` : null,
    limits.max_retries != null ? `${limits.max_retries} retries` : null,
  ].filter(Boolean) as string[];
  if (parts.length === 0) return null;
  const last = parts.pop();
  return parts.length ? `${parts.join(', ')} or ${last}` : (last as string);
}

function sameLimits(breakers: CircuitBreaker[]): boolean {
  const keys = new Set(breakers.map((cb) => JSON.stringify(cb.limits ?? null)));
  return keys.size <= 1;
}

function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

interface Workflow {
  id: string;
  incidentId: string | null;
  runs: AgentRun[];
  finishedAt: string | null;
  steps: number;
  failed: number;
  inProgress: number;
}

function groupWorkflows(runs: AgentRun[]): Workflow[] {
  const byId = new Map<string, AgentRun[]>();
  runs.forEach((r) => {
    const key = r.workflow_id || r.id;
    byId.set(key, [...(byId.get(key) ?? []), r]);
  });
  const rank = (agent: string) => {
    const i = PIPELINE.indexOf(agent);
    return i === -1 ? PIPELINE.length : i;
  };
  const workflows = [...byId.entries()].map(([id, list]) => {
    const ordered = [...list].sort((a, b) => rank(a.agent_id) - rank(b.agent_id));
    const times = ordered.map((r) => r.completed_at).filter(Boolean) as string[];
    return {
      id,
      incidentId: ordered.find((r) => r.incident_id)?.incident_id ?? null,
      runs: ordered,
      finishedAt: times.sort().pop() ?? null,
      steps: ordered.reduce((sum, r) => sum + (r.step_count ?? 0), 0),
      failed: ordered.filter((r) => runStatusTone(r.status) === 'bad').length,
      inProgress: ordered.filter((r) => !r.completed_at).length,
    };
  });
  // Newest first; unfinished workflows go to the top.
  return workflows.sort((a, b) => (b.finishedAt ?? '9999').localeCompare(a.finishedAt ?? '9999'));
}

function workflowOutcome(w: Workflow): { tone: StatusTone; label: string } {
  if (w.failed > 0) return { tone: 'bad', label: `${w.failed} of ${w.runs.length} failed` };
  if (w.inProgress > 0) return { tone: 'accent', label: 'In progress' };
  return { tone: 'good', label: 'Completed' };
}

/* ---------------------------------------------------------------------------
 * One analysis, expanded: what each agent did and found.
 * ------------------------------------------------------------------------- */

const WorkflowDetail: React.FC<{
  workflow: Workflow;
  knownSpans: AgentSpan[];
  nameOf: (agentId: string) => string;
}> = ({ workflow, knownSpans, nameOf }) => {
  const [spans, setSpans] = useState<Record<string, AgentSpan[]>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const fromPage: Record<string, AgentSpan[]> = {};
    knownSpans.forEach((s) => {
      if (workflow.runs.some((r) => r.id === s.run_id)) {
        fromPage[s.run_id] = [...(fromPage[s.run_id] ?? []), s];
      }
    });
    setSpans(fromPage);
    const missing = workflow.runs.filter((r) => !fromPage[r.id]);
    if (missing.length === 0) return;
    Promise.allSettled(missing.map((r) => agentOpsApi.listSpans(r.id))).then((results) => {
      if (cancelled) return;
      const next = { ...fromPage };
      let failures = 0;
      results.forEach((res, i) => {
        if (res.status === 'fulfilled') next[missing[i].id] = res.value;
        else failures += 1;
      });
      setSpans(next);
      if (failures) setLoadError(`Traces for ${failures} ${failures === 1 ? 'agent' : 'agents'} could not be loaded.`);
    });
    return () => {
      cancelled = true;
    };
  }, [workflow, knownSpans]);

  return (
    <div className="flex flex-col gap-3 bg-surface-sunken px-6 py-5">
      {loadError && <p className="text-sm text-status-warn">{loadError}</p>}
      <ol className="flex flex-col gap-3">
        {workflow.runs.map((run, index) => {
          const runSpans = spans[run.id] ?? [];
          const evidence = runSpans.flatMap((s) =>
            Array.isArray(s.payload?.evidence) ? (s.payload.evidence as string[]) : [],
          );
          const uniqueEvidence = [...new Set(evidence)];
          const spanDuration = runSpans
            .map((s) => s.duration_ms ?? (s.payload?.duration_ms as number | undefined))
            .find((d) => d != null);
          return (
            <li key={run.id} className="panel-flat px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line font-mono text-sm text-ink-muted">
                    {index + 1}
                  </span>
                  <span className="text-base font-semibold text-ink">{nameOf(run.agent_id)}</span>
                  <StatusPill tone={runStatusTone(run.status)} label={humanize(run.status)} />
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-ink-muted">
                  <span>
                    {run.step_count} {run.step_count === 1 ? 'step' : 'steps'}
                  </span>
                  <span>
                    {run.retry_count} {run.retry_count === 1 ? 'retry' : 'retries'}
                  </span>
                  <span>{formatDuration(run.duration_ms ?? spanDuration)}</span>
                  <span className="flex items-center gap-1 font-mono text-ink-faint">
                    {run.id}
                    <CopyButton value={run.id} label="Copy run ID" />
                  </span>
                </div>
              </div>
              {run.error_message && (
                <p className="mt-3 text-sm text-status-bad">{run.error_message}</p>
              )}
              {uniqueEvidence.length > 0 ? (
                <ul className="mt-3 flex flex-col gap-1.5 border-t border-line pt-3">
                  {uniqueEvidence.map((line) => (
                    <li key={line} className="text-sm leading-relaxed text-ink-muted">
                      {line}
                    </li>
                  ))}
                </ul>
              ) : (
                spans[run.id] && (
                  <p className="mt-3 border-t border-line pt-3 text-sm text-ink-faint">
                    This agent recorded no findings for this run.
                  </p>
                )
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

/* ---------------------------------------------------------------------------
 * Page.
 * ------------------------------------------------------------------------- */

export const AgentOpsPage: React.FC = () => {
  const { user } = useAuth();
  const canControl = user?.role === 'manager' || user?.role === 'admin';

  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [circuitBreakers, setCircuitBreakers] = useState<CircuitBreaker[]>([]);
  const [spans, setSpans] = useState<AgentSpan[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [breakersError, setBreakersError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAgentId, setPendingAgentId] = useState<string | null>(null);

  const loadAgentOpsData = useCallback(async () => {
    const [runsRes, cbRes, spansRes] = await Promise.allSettled([
      agentOpsApi.listRuns(),
      agentOpsApi.listCircuitBreakers(),
      agentOpsApi.listSpans(),
    ]);

    if (runsRes.status === 'fulfilled') {
      setRuns(runsRes.value);
      setRunsError(null);
    } else {
      setRunsError(errorMessage(runsRes.reason, 'Could not load agent runs.'));
    }

    if (cbRes.status === 'fulfilled') {
      setCircuitBreakers(cbRes.value);
      setBreakersError(null);
    } else {
      setBreakersError(errorMessage(cbRes.reason, 'Could not load the agents.'));
    }

    if (spansRes.status === 'fulfilled') {
      setSpans(spansRes.value);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    loadAgentOpsData();
  }, [loadAgentOpsData]);

  const refresh = async () => {
    setRefreshing(true);
    await loadAgentOpsData();
    setRefreshing(false);
  };

  const retry = () => {
    setLoading(true);
    loadAgentOpsData();
  };

  const handleTrip = async (agentId: string) => {
    setActionError(null);
    setPendingAgentId(agentId);
    try {
      await agentOpsApi.tripCircuitBreaker(agentId, 'Manual operator test trip');
      await loadAgentOpsData();
    } catch (err) {
      setActionError(`Test stop failed for ${humanize(agentId)}: ${errorMessage(err, 'The request did not complete.')}`);
    } finally {
      setPendingAgentId(null);
    }
  };

  const handleReset = async (agentId: string) => {
    setActionError(null);
    setPendingAgentId(agentId);
    try {
      await agentOpsApi.resetCircuitBreaker(agentId);
      await loadAgentOpsData();
    } catch (err) {
      setActionError(`Reset failed for ${humanize(agentId)}: ${errorMessage(err, 'The request did not complete.')}`);
    } finally {
      setPendingAgentId(null);
    }
  };

  const stopped = circuitBreakers.filter(isStopped);
  const workflows = useMemo(() => groupWorkflows(runs), [runs]);
  const sharedLimits = circuitBreakers.length > 0 && sameLimits(circuitBreakers);
  const sharedLimitsText = sharedLimits ? limitsSentence(circuitBreakers[0].limits) : null;

  const agentName = (cb: CircuitBreaker) => cb.agent_name || humanize(cb.agent_id);
  const namesById = useMemo(
    () => new Map(circuitBreakers.map((cb) => [cb.agent_id, cb.agent_name])),
    [circuitBreakers],
  );
  const nameOf = useCallback((id: string) => namesById.get(id) || humanize(id), [namesById]);

  /* ----- Health banner ---------------------------------------------------- */

  let banner: React.ReactNode = null;
  if (!loading && !breakersError && circuitBreakers.length > 0) {
    if (stopped.length === 0) {
      banner = (
        <AlertStrip tone="good" icon={<CheckCircle2 className="h-5 w-5" aria-hidden="true" />}>
          <span className="font-semibold">All {circuitBreakers.length} agents are running.</span>{' '}
          <span className="text-ink-muted">Each one stops on its own if a run goes past its limits.</span>
        </AlertStrip>
      );
    } else {
      const first = stopped[0];
      banner = (
        <AlertStrip
          tone="bad"
          icon={<AlertTriangle className="h-5 w-5" aria-hidden="true" />}
          action={
            canControl && stopped.length === 1 ? (
              <button
                type="button"
                className="btn btn-primary gap-2"
                onClick={() => handleReset(first.agent_id)}
                disabled={pendingAgentId === first.agent_id}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>{pendingAgentId === first.agent_id ? 'Resetting…' : `Reset ${agentName(first)}`}</span>
              </button>
            ) : undefined
          }
        >
          <span className="font-semibold">
            {stopped.length === 1
              ? `${agentName(first)} is stopped.`
              : `${stopped.length} agents are stopped: ${stopped.map(agentName).join(', ')}.`}
          </span>{' '}
          <span className="text-ink-muted">
            {stopped.length === 1 && first.reason ? `${first.reason}. ` : ''}
            Incident analysis cannot finish until {stopped.length === 1 ? 'it is' : 'they are'} reset
            {canControl ? '.' : ' by a manager or admin.'}
          </span>
        </AlertStrip>
      );
    }
  }

  /* ----- Agents ----------------------------------------------------------- */

  let agentsBody: React.ReactNode;
  if (loading && circuitBreakers.length === 0 && !breakersError) {
    agentsBody = <LoadingState label="Loading agents…" />;
  } else if (breakersError) {
    agentsBody = (
      <ErrorState
        title="Could not load the agents"
        reason={breakersError}
        action={
          <button type="button" className="btn btn-secondary" onClick={retry}>
            Try again
          </button>
        }
      />
    );
  } else if (circuitBreakers.length === 0) {
    agentsBody = (
      <EmptyState
        title="No agents registered"
        description="The server reported no agents. They appear here once the backend has started its agent workflow; reload after the server has finished starting."
        action={
          <button type="button" className="btn btn-secondary" onClick={retry}>
            Reload
          </button>
        }
      />
    );
  } else {
    agentsBody = (
      <div className="overflow-x-auto">
        <table className="data-table data-table-roomy min-w-[720px]">
          <thead>
            <tr>
              <th>Agent</th>
              <th>Status</th>
              <th>Last stop</th>
              <th style={{ textAlign: 'right' }}>Times stopped</th>
              {!sharedLimits && <th>Limits</th>}
              <th style={{ textAlign: 'right' }}>
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {circuitBreakers.map((cb) => {
              const isOff = isStopped(cb);
              const state = breakerState(cb);
              const busy = pendingAgentId === cb.agent_id;
              return (
                <tr
                  key={cb.agent_id}
                  style={isOff ? { backgroundColor: 'var(--color-status-bad-soft)' } : undefined}
                >
                  <td title={cb.agent_id}>
                    <span className="text-base font-semibold text-ink">{agentName(cb)}</span>
                  </td>
                  <td>
                    <StatusPill tone={state.tone} label={state.label} />
                  </td>
                  <td className="max-w-[360px]">
                    {cb.tripped_at || (isOff && cb.reason) ? (
                      <div className="flex flex-col gap-0.5">
                        <span className={`text-sm ${isOff ? 'font-medium text-status-bad' : 'text-ink-muted'}`}>
                          {cb.reason || 'No reason recorded'}
                        </span>
                        {cb.tripped_at && (
                          <span className="text-sm text-ink-faint">{formatDateTime(cb.tripped_at)}</span>
                        )}
                      </div>
                    ) : (
                      <span className="text-sm text-ink-faint">{cb.trip_count > 0 ? '—' : 'Never stopped'}</span>
                    )}
                  </td>
                  <td className="text-right font-mono text-sm tabular-nums text-ink-muted">{cb.trip_count}</td>
                  {!sharedLimits && (
                    <td className="text-sm text-ink-muted">{limitsSentence(cb.limits) ?? 'No limits reported'}</td>
                  )}
                  <td className="text-right">
                    {!canControl ? (
                      <span className="text-sm text-ink-faint">Manager only</span>
                    ) : isOff ? (
                      <button
                        type="button"
                        className="btn btn-primary gap-2"
                        onClick={() => handleReset(cb.agent_id)}
                        disabled={busy}
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        <span>{busy ? 'Resetting…' : 'Reset'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => handleTrip(cb.agent_id)}
                        disabled={busy}
                        title="Stop this agent on purpose to check that analysis halts"
                      >
                        {busy ? 'Stopping…' : 'Test stop'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  /* ----- Analyses --------------------------------------------------------- */

  let analysesBody: React.ReactNode;
  if (loading && runs.length === 0 && !runsError) {
    analysesBody = <LoadingState label="Loading recent analyses…" />;
  } else if (runsError) {
    analysesBody = (
      <div className="p-5">
        <ErrorState
          title="Could not load agent runs"
          reason={runsError}
          action={
            <button type="button" className="btn btn-secondary" onClick={retry}>
              Try again
            </button>
          }
        />
      </div>
    );
  } else if (workflows.length === 0) {
    analysesBody = (
      <div className="p-5">
        <EmptyState
          title="No analyses yet"
          description="A run is recorded each time an incident is analysed. Open an incident and press Analyze to see the agents work here."
          action={
            <Link to="/incidents" className="btn btn-secondary">
              Go to incidents
            </Link>
          }
        />
      </div>
    );
  } else {
    analysesBody = (
      <ul className="divide-y divide-line">
        {workflows.map((w) => {
          const open = expanded === w.id;
          const outcome = workflowOutcome(w);
          return (
            <li key={w.id}>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : w.id)}
                  aria-expanded={open}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <ChevronRight
                    className={`h-5 w-5 shrink-0 text-ink-faint transition-transform ${open ? 'rotate-90' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0">
                    <span className="block text-base font-semibold text-ink">
                      {w.finishedAt ? formatDateTime(w.finishedAt) : 'Still running'}
                    </span>
                    <span className="block text-sm text-ink-muted">
                      {w.runs.length} {w.runs.length === 1 ? 'agent' : 'agents'} · {w.steps}{' '}
                      {w.steps === 1 ? 'step' : 'steps'}
                    </span>
                  </span>
                </button>
                {w.incidentId ? (
                  <Link to={`/incidents/${w.incidentId}`} className="link font-mono text-sm">
                    {w.incidentId}
                  </Link>
                ) : (
                  <span className="text-sm text-ink-faint">No incident</span>
                )}
                <StatusPill tone={outcome.tone} label={outcome.label} />
              </div>
              {open && <WorkflowDetail workflow={w} knownSpans={spans} nameOf={nameOf} />}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Governance"
        title="AgentOps"
        description="Check that every AI agent is running, and see what each one did when an incident was analysed."
        actions={
          <>
            <button type="button" className="btn btn-secondary gap-2" onClick={refresh} disabled={refreshing}>
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
            </button>
            <AboutPopover title="About AgentOps">
              <p>
                Every AI agent runs behind a circuit breaker. If a run goes past its limits, the breaker
                trips: the agent stops, and incident analysis cannot finish until someone resets it.
              </p>
              <p>
                Limits come from the server's circuit breaker configuration: maximum steps, maximum
                duration, maximum repeated calls and maximum retries.
              </p>
              <p>
                "Test stop" trips a breaker on purpose so you can check that the agent halts. Stopping
                and resetting needs a manager or admin role.
              </p>
              <p>
                An analysis runs the agents in order: triage, knowledge, risk, workforce, response. Open
                one to see each agent's steps, retries, run ID and the evidence it recorded.
              </p>
            </AboutPopover>
          </>
        }
      />

      {banner}

      {actionError && (
        <AlertStrip
          tone="bad"
          icon={<AlertTriangle className="h-5 w-5" aria-hidden="true" />}
          action={
            <button type="button" className="btn btn-ghost" onClick={() => setActionError(null)}>
              Dismiss
            </button>
          }
        >
          {actionError}
        </AlertStrip>
      )}

      <Section
        title="Agents"
        description={
          breakersError || circuitBreakers.length === 0
            ? undefined
            : sharedLimitsText
              ? `Each agent stops after ${sharedLimitsText} in one run.`
              : `${circuitBreakers.length} agents · ${stopped.length} stopped`
        }
        bodyClassName="p-0 sm:px-6 sm:py-2"
      >
        {agentsBody}
      </Section>

      <Section
        title="Recent analyses"
        description={
          runsError || workflows.length === 0
            ? 'One row per incident analysis. Open a row to see what each agent did.'
            : `${workflows.length} ${workflows.length === 1 ? 'analysis' : 'analyses'} from the latest ${runs.length} agent runs. Open a row to see what each agent did.`
        }
        bodyClassName="p-0"
      >
        {analysesBody}
      </Section>
    </PageContainer>
  );
};

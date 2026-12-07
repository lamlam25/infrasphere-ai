import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { agentOpsApi } from '../services/api';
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
} from '../components/ui';
import type { StatusTone } from '../components/ui';
import { humanize, formatDateTime, runStatusTone, errorMessage } from '../lib/format';

/* ---------------------------------------------------------------------------
 * Display helpers — presentation only.
 * ------------------------------------------------------------------------- */

function isTripped(cb: CircuitBreaker): boolean {
  return cb.state === 'open' || cb.state === 'tripped';
}

function breakerState(cb: CircuitBreaker): { tone: StatusTone; label: string } {
  if (isTripped(cb)) return { tone: 'bad', label: 'Tripped' };
  if (cb.state === 'half_open') return { tone: 'warn', label: 'Testing' };
  if (cb.state === 'closed') return { tone: 'good', label: 'Normal' };
  return { tone: 'neutral', label: humanize(cb.state) };
}

function limitsText(limits: CircuitBreaker['limits'] | undefined): string {
  if (!limits) return 'No limits reported';
  const parts = [
    limits.max_steps != null ? `${limits.max_steps} steps` : null,
    limits.max_duration_seconds != null ? `${limits.max_duration_seconds} s` : null,
    limits.max_repeated_calls != null ? `${limits.max_repeated_calls} repeats` : null,
    limits.max_retries != null ? `${limits.max_retries} retries` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'No limits reported';
}

export const AgentOpsPage: React.FC = () => {
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [circuitBreakers, setCircuitBreakers] = useState<CircuitBreaker[]>([]);
  const [spans, setSpans] = useState<AgentSpan[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [breakersError, setBreakersError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAgentId, setPendingAgentId] = useState<string | null>(null);

  // Spans and the selected run are loaded/kept for parity with the existing
  // data flow; they are not rendered on this page yet.
  void spans;
  void selectedRunId;

  useEffect(() => {
    loadAgentOpsData();
  }, []);

  const loadAgentOpsData = async () => {
    const [runsRes, cbRes, spansRes] = await Promise.allSettled([
      agentOpsApi.listRuns(),
      agentOpsApi.listCircuitBreakers(),
      agentOpsApi.listSpans(),
    ]);

    if (runsRes.status === 'fulfilled') {
      setRuns(runsRes.value);
      setRunsError(null);
      if (runsRes.value.length > 0) {
        setSelectedRunId(runsRes.value[0].id);
      }
    } else {
      setRunsError(errorMessage(runsRes.reason, 'Could not load agent runs.'));
    }

    if (cbRes.status === 'fulfilled') {
      setCircuitBreakers(cbRes.value);
      setBreakersError(null);
    } else {
      setBreakersError(errorMessage(cbRes.reason, 'Could not load circuit breakers.'));
    }

    if (spansRes.status === 'fulfilled') {
      setSpans(spansRes.value);
    }

    setLoading(false);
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
      setActionError(`Test trip failed for ${humanize(agentId)}: ${errorMessage(err, 'The request did not complete.')}`);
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

  const trippedCount = circuitBreakers.filter(isTripped).length;

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Governance"
        title="AgentOps"
        description="See each agent's circuit breaker and its recent runs."
        actions={
          <AboutPopover title="About AgentOps">
            <p>
              Every AI agent runs behind a circuit breaker. If a run goes past its limits, the breaker
              trips and the agent stops until someone resets it.
            </p>
            <p>
              Limits come from the server's circuit breaker configuration: max steps, max duration, max
              repeated calls, max retries.
            </p>
            <p>
              "Test trip" opens a breaker on purpose so you can check that the agent stops. Tripping and
              resetting needs a manager or admin role; other roles see the reason if the server refuses.
            </p>
            <p>Runs are recorded each time an incident is analysed. Span traces are collected per run.</p>
          </AboutPopover>
        }
      />

      <Section
        title="Circuit breakers"
        description={
          breakersError
            ? undefined
            : `${circuitBreakers.length} ${circuitBreakers.length === 1 ? 'agent' : 'agents'} · ${trippedCount} tripped`
        }
        bodyClassName="flex flex-col gap-4"
      >
        {actionError && (
          <AlertStrip
            tone="bad"
            icon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />}
            action={
              <button type="button" className="btn btn-ghost" onClick={() => setActionError(null)}>
                Dismiss
              </button>
            }
          >
            {actionError}
          </AlertStrip>
        )}

        {loading && circuitBreakers.length === 0 && !breakersError ? (
          <LoadingState label="Loading circuit breakers…" />
        ) : breakersError ? (
          <ErrorState
            title="Could not load circuit breakers"
            reason={breakersError}
            action={
              <button type="button" className="btn btn-secondary" onClick={retry}>
                Try again
              </button>
            }
          />
        ) : circuitBreakers.length === 0 ? (
          <EmptyState
            title="No agents registered"
            description="The server returned no circuit breakers, so no agents are registered yet. Agents appear here once the backend has started its agent workflow."
            action={
              <button type="button" className="btn btn-secondary" onClick={retry}>
                Reload
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table data-table-roomy min-w-[760px]">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>State</th>
                  <th>Details</th>
                  <th>Limits</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {circuitBreakers.map((cb) => {
                  const tripped = isTripped(cb);
                  const state = breakerState(cb);
                  const busy = pendingAgentId === cb.agent_id;
                  return (
                    <tr
                      key={cb.agent_id}
                      style={
                        tripped
                          ? {
                              // Inline so the shared .data-table row hover rule cannot hide the tint.
                              backgroundColor: 'var(--color-status-bad-soft)',
                            }
                          : undefined
                      }
                    >
                      <td
                        style={
                          tripped
                            ? { boxShadow: 'inset 3px 0 0 var(--color-status-bad)' } /* red bar on the row's left edge */
                            : undefined
                        }
                      >
                        <div className="text-base font-semibold text-ink">{cb.agent_name || humanize(cb.agent_id)}</div>
                        <div className="font-mono text-sm text-ink-faint">{cb.agent_id}</div>
                      </td>
                      <td>
                        <StatusPill tone={state.tone} label={state.label} />
                      </td>
                      <td className="max-w-[320px]">
                        {tripped ? (
                          <div className="flex flex-col gap-1">
                            <span className="text-sm font-medium text-status-bad">
                              {cb.reason ? cb.reason : 'No reason recorded'}
                            </span>
                            <span className="text-sm text-ink-muted">
                              Tripped {cb.trip_count} {cb.trip_count === 1 ? 'time' : 'times'}
                              {cb.tripped_at ? ` · ${formatDateTime(cb.tripped_at)}` : ''}
                            </span>
                          </div>
                        ) : cb.trip_count > 0 ? (
                          <span className="text-sm text-ink-muted">
                            Tripped {cb.trip_count} {cb.trip_count === 1 ? 'time' : 'times'} before
                          </span>
                        ) : (
                          <span className="text-sm text-ink-faint">Never tripped</span>
                        )}
                      </td>
                      <td>
                        <span className="text-sm text-ink-muted">{limitsText(cb.limits)}</span>
                      </td>
                      <td className="text-right">
                        {tripped ? (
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
                            className="btn btn-secondary"
                            onClick={() => handleTrip(cb.agent_id)}
                            disabled={busy}
                          >
                            {busy ? 'Tripping…' : 'Test trip'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        title="Recent runs"
        description={runsError || runs.length === 0 ? undefined : `Latest ${runs.length} ${runs.length === 1 ? 'run' : 'runs'}`}
      >
        {loading && runs.length === 0 && !runsError ? (
          <LoadingState label="Loading runs…" />
        ) : runsError ? (
          <ErrorState
            title="Could not load agent runs"
            reason={runsError}
            action={
              <button type="button" className="btn btn-secondary" onClick={retry}>
                Try again
              </button>
            }
          />
        ) : runs.length === 0 ? (
          <EmptyState
            title="No agent runs yet"
            description="Runs are recorded when an incident is analysed. Open an incident and run the analysis."
            action={
              <Link to="/incidents" className="btn btn-secondary">
                Go to incidents
              </Link>
            }
          />
        ) : (
          <div className="table-scroll max-h-[560px]">
            <table className="data-table data-table-roomy min-w-[760px]">
              <thead>
                <tr>
                  <th>Run ID</th>
                  <th>Incident</th>
                  <th>Agent</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Steps</th>
                  <th>Completed</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono text-sm text-ink">{r.id}</td>
                    <td>
                      {r.incident_id ? (
                        <Link to={`/incidents/${r.incident_id}`} className="link font-mono text-sm">
                          {r.incident_id}
                        </Link>
                      ) : (
                        <span className="text-ink-faint">—</span>
                      )}
                    </td>
                    <td className="text-sm text-ink">{humanize(r.agent_id)}</td>
                    <td>
                      <StatusPill tone={runStatusTone(r.status)} label={humanize(r.status)} />
                    </td>
                    <td className="text-right font-mono text-sm tabular-nums">{r.step_count}</td>
                    <td className="whitespace-nowrap text-sm text-ink-muted">
                      {r.completed_at ? formatDateTime(r.completed_at) : 'In progress'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </PageContainer>
  );
};

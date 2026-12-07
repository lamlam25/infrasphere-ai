import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Play } from 'lucide-react';
import { incidentsApi } from '../services/api';
import { Incident } from '../types';
import {
  PageContainer,
  PageHeader,
  Section,
  StatusPill,
  Tag,
  Meter,
  LoadingState,
  EmptyState,
  ErrorState,
  AboutPopover,
  AlertStrip,
  type StatusTone,
} from '../components/ui';
import {
  humanize,
  severityTone,
  incidentStatusTone,
  errorMessage,
} from '../lib/format';

/* ---------------------------------------------------------------------------
 * Display helpers — pure presentation, no data invention.
 * ------------------------------------------------------------------------- */

/** Same thresholds the original score colouring used, mapped to status tones. */
function riskTone(score: number): StatusTone {
  if (score >= 75) return 'bad';
  if (score >= 50) return 'warn';
  if (score >= 25) return 'neutral';
  return 'good';
}

function formatCoordinates(lat: number | null, lon: number | null): string | null {
  if (lat === null || lat === undefined || lon === null || lon === undefined) return null;
  return `${lat}°N, ${lon}°E`;
}

/** The five pipeline stages, in the order the backend runs them. */
const PIPELINE_STEPS = [
  { step: 1, name: 'Triage agent', desc: 'Classifies the report (TF-IDF + LinearSVC).' },
  { step: 2, name: 'Knowledge Grid', desc: 'Retrieves guideline passages with citations.' },
  { step: 3, name: 'Risk agent', desc: 'Scores telemetry and risk indicators.' },
  { step: 4, name: 'WorkforceOS', desc: 'Breaks the work into tasks and matches teams.' },
  { step: 5, name: 'Response agent', desc: 'Writes the recommendation for human approval.' },
];

/* ---------------------------------------------------------------------------
 * Page
 * ------------------------------------------------------------------------- */

export const IncidentDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [incident, setIncident] = useState<Incident | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [workflowResult, setWorkflowResult] = useState<any>(null);
  const [risk, setRisk] = useState<any>(null);
  const [riskError, setRiskError] = useState<string | null>(null);

  // The id currently shown. Responses for an older route id are ignored so a
  // slow request cannot overwrite the incident the user navigated to.
  const currentIdRef = useRef<string | undefined>(id);
  currentIdRef.current = id;

  const loadIncident = useCallback(async (incId: string) => {
    try {
      const data = await incidentsApi.get(incId);
      if (currentIdRef.current !== incId) return;
      setIncident(data);
      setLoadError(null);
    } catch (err) {
      if (currentIdRef.current !== incId) return;
      setLoadError(errorMessage(err, 'Failed to load incident from the backend.'));
    } finally {
      if (currentIdRef.current === incId) setIsLoading(false);
    }
  }, []);

  /**
   * Load the persisted risk assessment. The endpoint computes the score on
   * the fly when no assessment row exists yet, so the value is always real.
   * A missing risk assessment is not fatal — the incident is still usable.
   */
  const loadRisk = useCallback(async (incId: string) => {
    try {
      const res = await incidentsApi.getRisk(incId);
      if (currentIdRef.current !== incId) return;
      setRisk(res);
      setRiskError(null);
    } catch (err) {
      if (currentIdRef.current !== incId) return;
      setRisk(null);
      setRiskError(errorMessage(err, 'Could not load the risk assessment.'));
    }
  }, []);

  useEffect(() => {
    if (!id) return;
    // Clear everything from the previous incident before loading this one.
    setIsLoading(true);
    setIncident(null);
    setLoadError(null);
    setWorkflowResult(null);
    setAnalysisError(null);
    setRisk(null);
    setRiskError(null);
    loadIncident(id);
    loadRisk(id);
  }, [id, loadIncident, loadRisk]);

  const handleRunInvestigation = async () => {
    if (!id) return;
    setIsAnalyzing(true);
    setAnalysisError(null);

    try {
      // The backend runs the 5-agent pipeline and returns the completed
      // workflow state. Progress is not faked with timers.
      const res = await incidentsApi.analyze(id);
      if (currentIdRef.current !== id) return;
      setWorkflowResult(res);
      await loadIncident(id);
      await loadRisk(id);
    } catch (err) {
      setAnalysisError(errorMessage(err, 'Multi-agent analysis failed.'));
    } finally {
      setIsAnalyzing(false);
    }
  };

  /**
   * The recommendation, actions and citations all come from the Response
   * Agent's output inside the workflow result. Nothing here is authored in
   * the component — if the workflow produced nothing, the UI says so.
   */
  const responseResult =
    workflowResult?.agent_results?.response ||
    workflowResult?.agent_results?.response_agent ||
    null;

  const recommendationSummary: string | null = responseResult?.summary || null;

  const recommendedActions: string[] = Array.isArray(responseResult?.recommended_actions)
    ? responseResult.recommended_actions.map((a: any) =>
        typeof a === 'string' ? a : a?.description || a?.title || String(a)
      )
    : [];

  const citations: string[] = Array.isArray(responseResult?.evidence)
    ? responseResult.evidence
        .filter((e: any) => typeof e === 'string' && e.startsWith('Document ['))
        .map((e: string) => {
          const match = e.match(/^(Document \[[^\]]+\]: .*)$/);
          return match ? match[1] : e;
        })
    : [];

  /* -- Loading / not found ------------------------------------------------ */

  const backLink = (
    <Link to="/incidents" className="link inline-flex items-center gap-1.5 text-sm">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      <span>All incidents</span>
    </Link>
  );

  if (isLoading) {
    return (
      <PageContainer>
        {backLink}
        <PageHeader eyebrow="Monitor" title="Investigation" />
        <div className="panel">
          <LoadingState label="Loading incident…" />
        </div>
      </PageContainer>
    );
  }

  if (!incident) {
    return (
      <PageContainer>
        {backLink}
        <PageHeader eyebrow="Monitor" title="Investigation" />
        <ErrorState
          title="Incident not found"
          reason={loadError || `No incident record exists for "${id}".`}
          action={
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  if (!id) return;
                  setIsLoading(true);
                  loadIncident(id);
                }}
              >
                Try again
              </button>
              <Link to="/incidents" className="btn btn-ghost">
                Back to incident list
              </Link>
            </div>
          }
        />
      </PageContainer>
    );
  }

  const isFlagship = incident.id === 'INC-0041';
  const coordinates = formatCoordinates(incident.latitude, incident.longitude);
  const showResults =
    Boolean(workflowResult) ||
    incident.status === 'pending_approval' ||
    incident.status === 'approved';

  const riskScore = risk && typeof risk.risk_score === 'number' ? risk.risk_score : null;
  const riskFactors: [string, unknown][] =
    risk && risk.factors && typeof risk.factors === 'object' ? Object.entries(risk.factors) : [];
  const hasLimitations =
    risk && (risk.limitations?.length > 0 || risk.missing_indicators?.length > 0);

  const descriptionLine = [
    incident.id,
    incident.district || 'District not recorded',
    humanize(incident.category),
  ].join(' · ');

  return (
    <PageContainer>
      {backLink}

      <PageHeader
        eyebrow="Monitor"
        title={incident.title}
        description={descriptionLine}
        actions={
          <>
            <AboutPopover title="About this investigation">
              <p>
                Running the investigation sends this report through five agents in order:
                triage, Knowledge Grid retrieval, risk scoring, WorkforceOS team matching and
                the response agent. The result is a recommendation that a person must approve
                before anything happens.
              </p>
              <p>
                The risk score uses a weighted indicator model. When a live indicator is
                missing, the remaining weights are renormalised and the gap is listed under
                the score.
              </p>
              <p className="panel-flat px-4 py-3 font-mono text-xs text-ink-muted">
                R = 100(0.30W + 0.20F + 0.15P + 0.15E + 0.10H + 0.10S)
              </p>
            </AboutPopover>
            <button
              type="button"
              onClick={handleRunInvestigation}
              disabled={isAnalyzing}
              className="btn btn-primary gap-2 whitespace-nowrap"
            >
              {isAnalyzing ? (
                <>
                  <span
                    className="h-4 w-4 animate-spin rounded-full border-2 border-accent-ink border-t-transparent"
                    aria-hidden="true"
                  />
                  <span>Running agents…</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>Run investigation</span>
                </>
              )}
            </button>
          </>
        }
      />

      {/* Status line */}
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill
          tone={severityTone(incident.severity)}
          label={`${humanize(incident.severity)} severity`}
        />
        <StatusPill tone={incidentStatusTone(incident.status)} label={humanize(incident.status)} />
        {isFlagship && <Tag>Featured scenario</Tag>}
        {incident.is_synthetic && <Tag>Synthetic telemetry</Tag>}
        {coordinates && <span className="meta-text ml-1 font-mono">{coordinates}</span>}
      </div>

      {analysisError && (
        <ErrorState
          title="The investigation did not finish"
          reason={analysisError}
          action={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleRunInvestigation}
              disabled={isAnalyzing}
            >
              Try again
            </button>
          }
        />
      )}

      {workflowResult && (
        <AlertStrip tone="good">
          Investigation finished
          {workflowResult.workflow_id ? (
            <>
              {' '}
              — workflow <span className="font-mono">{workflowResult.workflow_id}</span>
            </>
          ) : null}
          .
        </AlertStrip>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* -------------------------- Main column -------------------------- */}
        <div className="flex min-w-0 flex-col gap-6">
          <Section title="Field report" description="The report as it was received.">
            <p className="whitespace-pre-line text-base leading-relaxed text-ink">
              {incident.description}
            </p>
          </Section>

          {showResults && (
            <Section
              title="Recommended response"
              description="Written by the response agent. A person must approve it before it is acted on."
              actions={
                <Link to="/approvals" className="btn btn-secondary gap-2">
                  <span>Go to approvals</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              }
            >
              {recommendationSummary ? (
                <p className="text-lg font-semibold leading-snug text-ink">
                  {recommendationSummary}
                </p>
              ) : workflowResult ? (
                <EmptyState
                  title="No written recommendation"
                  description="The workflow finished but the response agent returned no summary. Run the investigation again, or review the incident in the approval queue."
                />
              ) : (
                <EmptyState
                  title="No recommendation loaded"
                  description="Recommendations are shown after an investigation runs in this session. Run the investigation to generate one, or open the approval queue to review the saved one."
                  action={
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={handleRunInvestigation}
                      disabled={isAnalyzing}
                    >
                      Run investigation
                    </button>
                  }
                />
              )}

              {workflowResult && (
                <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <div className="min-w-0">
                    <h3 className="section-title mb-3">Recommended actions</h3>
                    {recommendedActions.length > 0 ? (
                      <ol className="divide-y divide-line rounded-xl border border-line">
                        {recommendedActions.map((action, i) => (
                          <li key={i} className="flex gap-3 px-4 py-3 text-base text-ink">
                            <span className="font-mono text-sm text-ink-faint">{i + 1}.</span>
                            <span className="min-w-0">{action}</span>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <EmptyState
                        title="No actions listed"
                        description="The response agent did not return any actions. Check the approval queue or run the investigation again."
                      />
                    )}
                  </div>

                  <div className="min-w-0">
                    <h3 className="section-title mb-3">Cited guidelines</h3>
                    {citations.length > 0 ? (
                      <ul className="divide-y divide-line rounded-xl border border-line">
                        {citations.map((c, i) => (
                          <li
                            key={i}
                            className="break-words px-4 py-3 text-sm leading-relaxed text-ink-muted"
                          >
                            {c}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <EmptyState
                        title="No document citations"
                        description="The workflow returned no guideline passages. Add guidelines in Knowledge Grid, then run the investigation again."
                        action={
                          <Link to="/knowledge" className="btn btn-secondary">
                            Open Knowledge Grid
                          </Link>
                        }
                      />
                    )}
                  </div>
                </div>
              )}
            </Section>
          )}

          <Section
            title="Investigation steps"
            description={
              workflowResult
                ? 'All five agents ran for this investigation.'
                : isAnalyzing
                  ? 'The agents are running now.'
                  : 'Not run in this session yet.'
            }
            bodyClassName="p-0"
          >
            <ol className="divide-y divide-line">
              {PIPELINE_STEPS.map((item) => (
                <li
                  key={item.step}
                  className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 w-6 shrink-0 font-mono text-sm text-ink-faint">
                      {item.step}
                    </span>
                    <div className="min-w-0">
                      <div className="text-base font-semibold text-ink">{item.name}</div>
                      <p className="text-sm text-ink-muted">{item.desc}</p>
                    </div>
                  </div>
                  <div className="shrink-0 pl-9 sm:pl-0">
                    {workflowResult ? (
                      <StatusPill tone="good" label="Done" />
                    ) : isAnalyzing ? (
                      <StatusPill tone="accent" label="Running" />
                    ) : (
                      <StatusPill tone="neutral" label="Not run" />
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </Section>
        </div>

        {/* -------------------------- Side column -------------------------- */}
        <div className="flex min-w-0 flex-col gap-6">
          <Section title="Risk score" description="Weighted indicator model, 0 to 100.">
            {riskScore !== null ? (
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="stat-value">{riskScore}</span>
                  <span className="stat-unit">/ 100</span>
                </div>
                {risk.risk_level && (
                  <div className="mt-3">
                    <StatusPill
                      tone={riskTone(riskScore)}
                      label={`${humanize(String(risk.risk_level))} hazard`}
                    />
                  </div>
                )}
              </div>
            ) : riskError ? (
              <ErrorState
                title="Risk score unavailable"
                reason={riskError}
                action={
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => id && loadRisk(id)}
                  >
                    Try again
                  </button>
                }
              />
            ) : (
              <EmptyState
                title="No risk assessment yet"
                description="The backend has not scored this incident. Run the investigation to compute one."
              />
            )}
          </Section>

          <Section title="Risk indicators" description="Each indicator on a 0 to 1 scale.">
            {riskFactors.length > 0 ? (
              <div className="flex flex-col gap-4">
                {riskFactors.map(([name, value]) => {
                  const num = Number(value);
                  return Number.isFinite(num) ? (
                    <Meter key={name} label={humanize(name)} value={num} hint={`${humanize(name)}: ${num.toFixed(3)}`} />
                  ) : (
                    <div key={name} className="flex justify-between gap-3 text-sm">
                      <span className="text-ink-muted">{humanize(name)}</span>
                      <span className="text-ink">{String(value)}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                title="No indicator breakdown"
                description={
                  risk
                    ? 'The risk assessment did not include individual indicators.'
                    : 'Indicators appear once the incident has a risk assessment. Run the investigation to compute one.'
                }
              />
            )}

            {hasLimitations && (
              <div className="mt-5 rounded-xl border border-status-warn/40 bg-status-warn-soft px-4 py-3">
                <div className="mb-1">
                  <StatusPill tone="warn" label="Model limitation" />
                </div>
                <p className="text-sm leading-relaxed text-ink">
                  {risk.limitations?.join(' ') ||
                    `Missing live indicator: ${(risk.missing_indicators ?? [])
                      .map((m: string) => humanize(m))
                      .join(', ')} (weights renormalised automatically).`}
                </p>
              </div>
            )}
          </Section>
        </div>
      </div>
    </PageContainer>
  );
};

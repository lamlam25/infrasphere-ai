import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  AlertTriangle,
  Play,
  CheckCircle,
  Clock,
  ShieldCheck,
  BookOpen,
  Users,
  Activity,
  ArrowRight,
  Info,
  Droplets,
  MapPin,
  ExternalLink
} from 'lucide-react';
import { incidentsApi } from '../services/api';
import { Incident } from '../types';

export const IncidentDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [incident, setIncident] = useState<Incident | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [workflowResult, setWorkflowResult] = useState<any>(null);
  const [risk, setRisk] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (id) {
      loadIncident(id);
    }
  }, [id]);

  const loadIncident = async (incId: string) => {
    try {
      const data = await incidentsApi.get(incId);
      setIncident(data);
      setError(null);
    } catch (err: any) {
      setError(
        err?.response?.data?.detail ||
        err?.message ||
        'Failed to load incident from the backend.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Load the persisted risk assessment. The endpoint computes the score on
   * the fly when no assessment row exists yet, so the value is always real.
   */
  const loadRisk = async (incId: string) => {
    try {
      const res = await incidentsApi.getRisk(incId);
      setRisk(res);
    } catch (err) {
      // A missing risk assessment is not fatal — the incident is still usable.
      setRisk(null);
    }
  };

  const handleRunInvestigation = async () => {
    if (!id) return;
    setIsAnalyzing(true);
    setError(null);

    try {
      // The backend runs the 5-agent pipeline and returns the completed
      // workflow state. Progress is not faked with timers — the pipeline
      // result itself drives the stepper.
      const res = await incidentsApi.analyze(id);
      setWorkflowResult(res);
      await loadIncident(id);
      await loadRisk(id);
    } catch (err: any) {
      setError(
        err?.response?.data?.detail ||
        err?.message ||
        'Multi-agent analysis failed.'
      );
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

  const recommendationSummary: string =
    responseResult?.summary ||
    (workflowResult
      ? 'The workflow completed without producing a textual recommendation.'
      : 'Run the multi-agent investigation to generate an operational recommendation.');

  const recommendedActions: string[] = Array.isArray(
    responseResult?.recommended_actions
  )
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

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!incident) {
    return (
      <div className="p-6 rounded-xl bg-red-950/30 border border-red-500/40 text-red-200 text-xs">
        <div className="font-semibold text-red-300 mb-1">Incident not found</div>
        <div>{error || `No incident record exists for "${id}".`}</div>
        <Link
          to="/incidents"
          className="inline-block mt-3 text-emerald-400 underline font-semibold"
        >
          Back to incident list
        </Link>
      </div>
    );
  }

  const isFlagship = incident.id === 'INC-0041';

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Dossier Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div className="flex items-center space-x-2.5">
              <span className="font-mono text-sm font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
                {incident.id}
              </span>
              {isFlagship && (
                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-emerald-600 text-white shadow-sm">
                  Flagship Demo
                </span>
              )}
              {incident.is_synthetic && (
                <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                  Synthetic Telemetry
                </span>
              )}
            </div>
            <h1 className="text-xl font-bold text-white mt-2">{incident.title}</h1>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 mt-1.5">
              <span className="flex items-center space-x-1">
                <MapPin className="w-3.5 h-3.5 text-slate-500" />
                <span>District: <strong className="text-slate-200">{incident.district}</strong></span>
              </span>
              <span>•</span>
              <span>Category: <strong className="text-slate-200 capitalize">{incident.category.replace('_', ' ')}</strong></span>
              <span>•</span>
              <span>Coordinates: <strong className="text-slate-200">{incident.latitude}°N, {incident.longitude}°E</strong></span>
              <span>•</span>
              <span>Severity: <strong className="text-red-400 uppercase">{incident.severity}</strong></span>
            </div>
          </div>

          <div className="flex items-center space-x-3">
            <button
              onClick={handleRunInvestigation}
              disabled={isAnalyzing}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-semibold flex items-center space-x-2 transition-all shadow-lg shadow-emerald-900/40"
            >
              {isAnalyzing ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              ) : (
                <Play className="w-4 h-4 fill-white" />
              )}
              <span>{isAnalyzing ? 'Executing Agent Pipeline...' : 'Run Multi-Agent Investigation'}</span>
            </button>
          </div>
        </div>

        {/* Incident Narrative / Report */}
        <div className="mt-4">
          <div className="text-xs uppercase font-semibold text-slate-400 tracking-wider mb-1">
            Incoming Field Report
          </div>
          <div className="p-3 bg-slate-950 rounded-lg text-xs text-slate-300 leading-relaxed border border-slate-800/80">
            {incident.description}
          </div>
        </div>
      </div>

      {/* Multi-Agent Execution Pipeline Stepper */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
        <h3 className="text-sm font-bold text-white mb-4 flex items-center justify-between">
          <span>5-Agent Autonomous Investigation Workflow</span>
          {workflowResult && (
            <span className="text-xs text-emerald-400 font-medium flex items-center space-x-1">
              <CheckCircle className="w-3.5 h-3.5" />
              <span>Workflow {workflowResult.workflow_id} Completed</span>
            </span>
          )}
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          {[
            { step: 1, name: 'Triage Agent', desc: 'TF-IDF + LinearSVC', icon: ShieldCheck },
            { step: 2, name: 'Knowledge Grid', desc: 'Dense RAG + Citations', icon: BookOpen },
            { step: 3, name: 'Risk Agent', desc: 'Telemetry & Indicators', icon: Droplets },
            { step: 4, name: 'WorkforceOS', desc: 'Decomposition & Match', icon: Users },
            { step: 5, name: 'Response Agent', desc: 'Synthesis & Approval', icon: Activity },
          ].map((item) => {
            const Icon = item.icon;
            const isDone = Boolean(workflowResult);
            const isCurrent = isAnalyzing;
            return (
              <div
                key={item.step}
                className={`p-3 rounded-xl border transition-all ${
                  isDone
                    ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300'
                    : isCurrent
                    ? 'bg-blue-950/40 border-blue-500/50 text-blue-200 animate-pulse'
                    : 'bg-slate-950 border-slate-800 text-slate-500'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <Icon className="w-4 h-4" />
                  <span className="text-[10px] font-mono font-bold">Step {item.step}</span>
                </div>
                <div className="font-semibold text-xs text-slate-200">{item.name}</div>
                <div className="text-[10px] text-slate-400 mt-0.5">{item.desc}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Investigation Results (Shown when completed or analyzed) */}
      {(workflowResult || incident.status === 'pending_approval' || incident.status === 'approved') && (
        <div className="space-y-6">
          {/* Risk Assessment & Model Transparency */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Risk Gauge Card */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between">
              <div>
                <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                  Risk Prioritization Score
                </div>
                <div className="flex items-baseline space-x-2">
                  {risk ? (
                    <>
                      <div
                        className={`text-4xl font-extrabold font-mono ${
                          risk.risk_score >= 75
                            ? 'text-red-400'
                            : risk.risk_score >= 50
                            ? 'text-orange-400'
                            : risk.risk_score >= 25
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {risk.risk_score}
                      </div>
                      <div className="text-sm font-semibold text-slate-500">/ 100</div>
                    </>
                  ) : (
                    <div className="text-xs text-slate-500 py-4">
                      No risk assessment computed for this incident yet.
                    </div>
                  )}
                </div>
                {risk && (
                  <span className="inline-block mt-2 px-2.5 py-0.5 rounded-full text-xs font-bold uppercase bg-slate-800 text-slate-200 border border-slate-700">
                    {risk.risk_level} Hazard Level
                  </span>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800 text-[11px] text-slate-400">
                Calculated by Weighted Indicator Model:
                <br />
                <code className="text-slate-300 font-mono text-[10px]">
                  R = 100(0.30W + 0.20F + 0.15P + 0.15E + 0.10H + 0.10S)
                </code>
              </div>
            </div>

            {/* Factor Indicators Breakdown */}
            <div className="md:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-5">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
                Assessed Indicators & Telemetry
              </div>
              {risk && risk.factors && Object.keys(risk.factors).length > 0 ? (
                <div className="space-y-2.5 text-xs">
                  {Object.entries(risk.factors).map(([name, value]) => {
                    const pct = Math.round(Number(value) * 100);
                    const barColor =
                      pct >= 75
                        ? 'bg-red-500'
                        : pct >= 50
                        ? 'bg-orange-500'
                        : pct >= 25
                        ? 'bg-amber-500'
                        : 'bg-emerald-500';
                    const textColor =
                      pct >= 75
                        ? 'text-red-400'
                        : pct >= 50
                        ? 'text-orange-400'
                        : pct >= 25
                        ? 'text-amber-400'
                        : 'text-emerald-400';
                    return (
                      <div key={name}>
                        <div className="flex justify-between text-slate-300 mb-1">
                          <span className="capitalize">
                            {name.replace(/_/g, ' ')}
                          </span>
                          <strong className={textColor}>
                            {Number(value).toFixed(3)}
                          </strong>
                        </div>
                        <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full ${barColor} rounded-full`}
                            style={{ width: `${Math.min(100, pct)}%` }}
                          ></div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-slate-500">
                  No indicator breakdown available.
                </div>
              )}

              {/* Model Transparency & Limitations Alert */}
              {risk &&
                (risk.limitations?.length > 0 ||
                  risk.missing_indicators?.length > 0) && (
                  <div className="mt-4 p-2.5 bg-slate-950 rounded-lg border border-slate-800 text-[11px] text-slate-400 flex items-start space-x-2">
                    <Info className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <strong className="text-slate-200">
                        Model Limitation Disclosure:
                      </strong>{' '}
                      {risk.limitations?.join(' ') ||
                        `Missing live indicator: ${risk.missing_indicators?.join(
                          ', '
                        )} (weights renormalized automatically).`}
                    </div>
                  </div>
                )}
            </div>
          </div>

          {/* Operational Recommendation & Human Approval Banner */}
          <div className="bg-gradient-to-r from-slate-900 via-slate-900 to-emerald-950/40 border border-emerald-500/30 rounded-2xl p-6 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
              <div>
                <div className="text-xs uppercase font-bold text-emerald-400 tracking-wider">
                  Recommended Operational Response
                </div>
                <h4 className="text-base font-bold text-white mt-1">
                  {recommendationSummary}
                </h4>
              </div>
              <Link
                to="/approvals"
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold flex items-center space-x-2 transition-colors shrink-0 shadow-lg shadow-emerald-900/40"
              >
                <span>Proceed to Human+AI Sign-off</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <div className="font-semibold text-slate-200 mb-2">
                  Recommended Actions:
                </div>
                {recommendedActions.length > 0 ? (
                  <ul className="space-y-1.5 text-slate-300">
                    {recommendedActions.map((action: string, i: number) => (
                      <li key={i} className="flex items-start space-x-2">
                        <span className="text-emerald-400">•</span>
                        <span>{action}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-slate-500">
                    No recommended actions were produced by the workflow.
                  </div>
                )}
              </div>

              <div>
                <div className="font-semibold text-slate-200 mb-2">
                  Grounded Citations &amp; Evidence:
                </div>
                {citations.length > 0 ? (
                  <div className="space-y-1.5 text-slate-400 font-mono text-[11px]">
                    {citations.map((c: string, i: number) => (
                      <div
                        key={i}
                        className="p-2 bg-slate-950 rounded border border-slate-800"
                      >
                        {c}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-slate-500">
                    The workflow returned no document citations.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  MapPin,
  Users,
  Bot,
  ChevronDown,
  Calculator,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { workforceApi } from '../services/api';
import { Team, Agent } from '../types';
import {
  PageHeader,
  Section,
  StatusPill,
  Tag,
  Meter,
  LoadingState,
  EmptyState,
  ErrorState,
} from '../components/ui';

/* ---------------------------------------------------------------------------
 * Types for the simulate-match response.
 * ------------------------------------------------------------------------- */

interface MatchResult {
  rank: number;
  team_id: string;
  team_name: string;
  district: string | null;
  zone: string | null;
  status: string | null;
  composite_score: number;
  breakdown: {
    skill_match: number;
    zone_proximity: number;
    availability: number;
    workload_factor: number;
  };
  matched_skills: string[];
  missing_skills: string[];
  explanation: string;
}

/* ---------------------------------------------------------------------------
 * Display helpers — pure presentation, no data invention.
 * ------------------------------------------------------------------------- */

/** `coastal_engineering` → `Coastal engineering`. */
function humanize(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

function teamTone(status: string | null | undefined): 'good' | 'warn' | 'bad' | 'neutral' {
  switch ((status ?? '').toLowerCase()) {
    case 'available':
      return 'good';
    case 'busy':
      return 'warn';
    case 'unavailable':
      return 'bad';
    default:
      return 'neutral';
  }
}

function agentTone(status: string | null | undefined): 'good' | 'warn' | 'bad' | 'neutral' {
  switch ((status ?? '').toLowerCase()) {
    case 'active':
      return 'good';
    case 'paused':
      return 'warn';
    case 'inactive':
      return 'bad';
    default:
      return 'neutral';
  }
}

/* ---------------------------------------------------------------------------
 * Page
 * ------------------------------------------------------------------------- */

export const WorkforceOSPage: React.FC = () => {
  const [teams, setTeams] = useState<Team[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedDistrict, setSelectedDistrict] = useState('Sunamganj');
  const [selectedSkill, setSelectedSkill] = useState('flood_response');
  const [simResults, setSimResults] = useState<MatchResult[]>([]);
  const [isSimulating, setIsSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const [showFormula, setShowFormula] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const [teamsData, agentsData] = await Promise.all([
          workforceApi.listTeams(),
          workforceApi.listAgents(),
        ]);
        if (cancelled) return;
        setTeams(Array.isArray(teamsData) ? teamsData : []);
        setAgents(Array.isArray(agentsData) ? agentsData : []);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Could not reach the WorkforceOS API.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSimulate = async () => {
    setIsSimulating(true);
    setSimError(null);
    try {
      const res = await workforceApi.simulateMatch(
        [selectedSkill, 'structural_inspection'],
        selectedDistrict,
      );
      setSimResults(Array.isArray(res) ? res : []);
    } catch (err) {
      setSimResults([]);
      setSimError(
        err instanceof Error ? err.message : 'The matching engine did not return a result.'
      );
    } finally {
      setIsSimulating(false);
    }
  };

  /* -- Derived view data ------------------------------------------------- */

  const districts = useMemo(() => {
    const names = new Set<string>();
    teams.forEach((t) => {
      const d = t.district || t.zone;
      if (d) names.add(d);
    });
    return Array.from(names).sort();
  }, [teams]);

  const skills = useMemo(() => {
    const names = new Set<string>();
    teams.forEach((t) => t.skills?.forEach((s) => names.add(s.skill)));
    return Array.from(names).sort();
  }, [teams]);

  const filteredTeams = useMemo(() => {
    const term = search.trim().toLowerCase();
    return teams.filter((team) => {
      const area = (team.district || team.zone || '').toLowerCase();
      const name = team.name.toLowerCase();
      const skillText = (team.skills ?? []).map((s) => s.skill).join(' ').toLowerCase();

      const matchesTerm =
        term.length === 0 ||
        name.includes(term) ||
        area.includes(term) ||
        skillText.includes(term);
      const matchesStatus = statusFilter === 'all' || team.status === statusFilter;

      return matchesTerm && matchesStatus;
    });
  }, [teams, search, statusFilter]);

  const topResult = simResults.length > 0 ? simResults[0] : null;

  /* -- Render ------------------------------------------------------------ */

  if (loading) {
    return (
      <div className="mx-auto max-w-[1600px]">
        <PageHeader title="WorkforceOS" eyebrow="Coordination" />
        <div className="panel mt-6">
          <LoadingState label="Loading teams and agents…" />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-[1600px]">
        <PageHeader title="WorkforceOS" eyebrow="Coordination" />
        <div className="mt-6">
          <ErrorState reason={loadError} />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[1600px] flex-col gap-6">
      {/* ---------------------------------------------------------------- */}
      {/* a) Header + formula popover                                     */}
      {/* ---------------------------------------------------------------- */}
      <PageHeader
        eyebrow="Coordination"
        title="WorkforceOS"
        description="Match human field response teams and AI agents to incidents with an explainable, weighted score."
        actions={
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowFormula((open) => !open)}
              aria-expanded={showFormula}
              aria-haspopup="dialog"
              className="btn btn-secondary gap-2"
            >
              <Calculator className="h-4 w-4" aria-hidden="true" />
              <span>How scoring works</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${showFormula ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {showFormula && (
              <>
                <button
                  type="button"
                  aria-label="Close scoring explanation"
                  className="fixed inset-0 z-10 cursor-default"
                  onClick={() => setShowFormula(false)}
                />
                <div
                  role="dialog"
                  aria-label="How scoring works"
                  className="panel absolute right-0 top-[52px] z-20 w-[min(420px,calc(100vw-2rem))] p-5 shadow-raised"
                >
                  <h3 className="section-title">How scoring works</h3>
                  <p className="meta-text mt-1.5 leading-relaxed">
                    Every team gets one score out of 100 from four factors. Each factor is
                    weighted so the biggest one counts most.
                  </p>

                  <ul className="mt-4 space-y-3">
                    {[
                      {
                        key: 'S',
                        weight: '0.40',
                        label: 'Skill',
                        text: 'How well the team’s recorded skills and proficiency cover the skills the task needs.',
                      },
                      {
                        key: 'Z',
                        weight: '0.25',
                        label: 'Proximity',
                        text: 'How close the team operates to the incident district — full marks in the same district, partial in the same division.',
                      },
                      {
                        key: 'A',
                        weight: '0.20',
                        label: 'Availability',
                        text: 'Whether the team is currently available, busy or unavailable.',
                      },
                      {
                        key: 'L',
                        weight: '0.15',
                        label: 'Workload',
                        text: 'How many active tasks the team already holds, against a five-task capacity.',
                      },
                    ].map((factor) => (
                      <li key={factor.key} className="flex gap-3">
                        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft font-mono text-sm font-bold text-accent">
                          {factor.key}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-baseline gap-x-2">
                            <span className="text-sm font-semibold text-ink">{factor.label}</span>
                            <span className="font-mono text-xs text-ink-faint">
                              weight {factor.weight}
                            </span>
                          </div>
                          <p className="mt-0.5 text-sm leading-relaxed text-ink-muted">
                            {factor.text}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <p className="panel-flat mt-4 px-4 py-3 font-mono text-xs text-ink-muted">
                    Score = 0.40·S + 0.25·Z + 0.20·A + 0.15·L
                  </p>
                </div>
              </>
            )}
          </div>
        }
      />

      {/* ---------------------------------------------------------------- */}
      {/* b) Matching form — the primary action                          */}
      {/* ---------------------------------------------------------------- */}
      <Section
        title="Find the best response team"
        description="Pick the incident location and the primary skill needed, then run the matching engine."
      >
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
          <div className="min-w-0">
            <label className="field-label" htmlFor="wf-district">
              Target district
            </label>
            <select
              id="wf-district"
              className="field"
              value={selectedDistrict}
              onChange={(e) => setSelectedDistrict(e.target.value)}
            >
              {districts.length === 0 && <option value="Sunamganj">Sunamganj</option>}
              {districts.map((district) => (
                <option key={district} value={district}>
                  {district}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label className="field-label" htmlFor="wf-skill">
              Primary required skill
            </label>
            <select
              id="wf-skill"
              className="field"
              value={selectedSkill}
              onChange={(e) => setSelectedSkill(e.target.value)}
            >
              {skills.length === 0 && <option value="flood_response">Flood response</option>}
              {skills.map((skill) => (
                <option key={skill} value={skill}>
                  {humanize(skill)}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:w-56">
            <button
              type="button"
              onClick={handleSimulate}
              disabled={isSimulating}
              className="btn btn-primary w-full whitespace-nowrap"
            >
              {isSimulating ? (
                <>
                  <span
                    className="h-4 w-4 animate-spin rounded-full border-2 border-accent-ink border-t-transparent"
                    aria-hidden="true"
                  />
                  <span>Matching teams…</span>
                </>
              ) : (
                <span>Run team match</span>
              )}
            </button>
          </div>
        </div>

        {simError && (
          <div className="mt-5">
            <ErrorState
              title="Matching failed"
              reason={simError}
              action={
                <button type="button" onClick={handleSimulate} className="btn btn-secondary">
                  Try again
                </button>
              }
            />
          </div>
        )}
      </Section>

      {/* ---------------------------------------------------------------- */}
      {/* c) Results                                                       */}
      {/* ---------------------------------------------------------------- */}
      {simResults.length > 0 && (
        <Section
          title="Ranked candidates"
          description="Highest composite score first. Bars show each factor against its weighted contribution."
          bodyClassName="p-0 sm:p-0"
        >
          <ul className="divide-y divide-line">
            {simResults.map((result, index) => {
              const isTop = index === 0;
              const outsideDistrict =
                !!selectedDistrict &&
                !!result.district &&
                result.district.toLowerCase() !== selectedDistrict.toLowerCase();

              return (
                <li
                  key={result.team_id}
                  className={`px-6 py-5 ${isTop ? 'bg-accent-soft/30' : ''}`}
                >
                  <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                    {/* Identity */}
                    <div className="min-w-0 lg:max-w-[42%]">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-sm font-bold text-ink-faint">
                          #{result.rank}
                        </span>
                        <h3 className="text-lg font-bold leading-tight text-ink">
                          {result.team_name}
                        </h3>
                        {isTop && <StatusPill tone="accent" label="Top match" />}
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="flex items-center gap-1.5 text-sm text-ink-muted">
                          <MapPin className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
                          <span className="font-medium text-ink">
                            {result.district ?? result.zone ?? 'District not recorded'}
                          </span>
                        </span>
                        <StatusPill
                          tone={teamTone(result.status)}
                          label={humanize(result.status ?? 'unknown')}
                        />
                      </div>

                      {outsideDistrict && (
                        <p className="mt-3 flex items-start gap-2 rounded-lg border border-status-warn/40 bg-status-warn-soft px-3 py-2 text-sm text-status-warn">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>
                            Outside the target district — this team operates in{' '}
                            <strong className="font-semibold">{result.district}</strong>, not{' '}
                            {selectedDistrict}.
                          </span>
                        </p>
                      )}

                      {result.missing_skills.length > 0 && (
                        <p className="mt-3 flex items-start gap-2 text-sm text-ink-muted">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-warn" aria-hidden="true" />
                          <span>
                            Missing:{' '}
                            <span className="text-ink">
                              {result.missing_skills.map(humanize).join(', ')}
                            </span>
                          </span>
                        </p>
                      )}
                    </div>

                    {/* Score */}
                    <div className="shrink-0 lg:text-right">
                      <div className="eyebrow">Composite score</div>
                      <div className="mt-1 flex items-baseline gap-2 lg:justify-end">
                        <span
                          className={`stat-value ${isTop ? 'text-accent' : ''}`}
                        >
                          {(result.composite_score * 100).toFixed(0)}
                        </span>
                        <span className="stat-unit">/ 100</span>
                      </div>
                    </div>

                    {/* Factor breakdown */}
                    <div className="grid shrink-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:w-[46%] lg:grid-cols-2">
                      <Meter
                        label="Skill"
                        weight={0.4}
                        value={result.breakdown.skill_match}
                        hint="Skill coverage and proficiency"
                      />
                      <Meter
                        label="Proximity"
                        weight={0.25}
                        value={result.breakdown.zone_proximity}
                        hint="Distance from the incident district"
                      />
                      <Meter
                        label="Availability"
                        weight={0.2}
                        value={result.breakdown.availability}
                        hint="Current availability status"
                      />
                      <Meter
                        label="Workload"
                        weight={0.15}
                        value={result.breakdown.workload_factor}
                        hint="Spare capacity against active tasks"
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* d) Team directory                                                */}
      {/* ---------------------------------------------------------------- */}
      <Section
        title="Response team directory"
        description={`${filteredTeams.length} of ${teams.length} teams shown`}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px]">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint"
                aria-hidden="true"
              />
              <input
                type="search"
                className="field"
                style={{ paddingLeft: '2.25rem' }}
                placeholder="Search teams, districts, skills"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search teams"
              />
            </div>

            <select
              className="field w-auto min-w-[150px]"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
            >
              <option value="all">All statuses</option>
              <option value="available">Available</option>
              <option value="busy">Busy</option>
              <option value="unavailable">Unavailable</option>
            </select>
          </div>
        }
      >
        {teams.length === 0 ? (
          <EmptyState
            title="No teams registered"
            description="No human response teams are recorded in the database yet."
          />
        ) : filteredTeams.length === 0 ? (
          <EmptyState
            title="No teams match your filters"
            description="Adjust the search term or the status filter to see more teams."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('all');
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredTeams.map((team) => {
              const skills = team.skills ?? [];
              const topSkills = skills
                .slice()
                .sort((a, b) => b.proficiency - a.proficiency)
                .slice(0, 3);
              const extra = skills.length - topSkills.length;

              return (
                <li key={team.id} className="panel-flat flex flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 text-base font-semibold leading-snug text-ink">
                      {team.name}
                    </h3>
                    <StatusPill
                      tone={teamTone(team.status)}
                      label={humanize(team.status)}
                    />
                  </div>

                  <p className="flex items-center gap-1.5 text-sm text-ink-muted">
                    <MapPin className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden="true" />
                    <span>{team.district || team.zone || 'District not recorded'}</span>
                  </p>

                  <div className="flex flex-wrap gap-1.5">
                    {topSkills.map((skill) => (
                      <Tag key={skill.skill} title={`${Math.round(skill.proficiency * 100)}% proficiency`}>
                        {humanize(skill.skill)}{' '}
                        <span className="ml-1 font-mono text-ink-faint">
                          {Math.round(skill.proficiency * 100)}%
                        </span>
                      </Tag>
                    ))}
                    {extra > 0 && <Tag title={skills.slice(3).map((s) => humanize(s.skill)).join(', ')}>+{extra} more</Tag>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {/* ---------------------------------------------------------------- */}
      {/* e) Agent roster                                                  */}
      {/* ---------------------------------------------------------------- */}
      <Section
        title="AI agent roster"
        description="Registered agents and the capabilities each one is seeded with."
      >
        {agents.length === 0 ? (
          <EmptyState
            title="No agents registered"
            description="No AI agents are recorded in the registry yet."
          />
        ) : (
          <ul className="divide-y divide-line">
            {agents.map((agent) => (
              <li
                key={agent.id}
                className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 md:flex-row md:items-start md:justify-between md:gap-6"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-raised text-ink-muted">
                    <Bot className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-base font-semibold leading-tight text-ink">
                        {agent.name}
                      </h3>
                      <StatusPill tone={agentTone(agent.status)} label={humanize(agent.status)} />
                    </div>
                    <p className="mt-1 text-sm text-ink-muted">{agent.role}</p>
                    {agent.description && (
                      <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-faint">
                        {agent.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap gap-1.5 md:max-w-[46%] md:justify-end">
                  {(agent.capabilities ?? []).map((capability) => (
                    <Tag key={capability}>{humanize(capability)}</Tag>
                  ))}
                  {(agent.capabilities ?? []).length === 0 && (
                    <span className="text-sm text-ink-faint">No capabilities recorded</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
};

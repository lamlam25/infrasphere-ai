import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { incidentsApi, secureAiApi } from '../services/api';
import { Incident } from '../types';
import {
  PageContainer,
  PageHeader,
  Section,
  StatusPill,
  Tag,
  LoadingState,
  EmptyState,
  ErrorState,
  AboutPopover,
  Modal,
} from '../components/ui';
import type { StatusTone } from '../components/ui';
import {
  humanize,
  severityTone,
  incidentStatusTone,
  errorMessage,
} from '../lib/format';

/* ---------------------------------------------------------------------------
 * Constants and helpers
 * ------------------------------------------------------------------------- */

/** Mirrors the backend IncidentCategory enum. */
const CATEGORY_OPTIONS: { value: string; label: string }[] = [
  { value: 'flooding', label: 'Flooding' },
  { value: 'road_damage', label: 'Road damage' },
  { value: 'bridge_damage', label: 'Bridge damage' },
  { value: 'drainage', label: 'Drainage' },
  { value: 'water_supply', label: 'Water supply' },
  { value: 'other', label: 'Other' },
];

const SEVERITY_OPTIONS: { value: string; label: string }[] = [
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

const FLAGSHIP_ID = 'INC-0041';
const BANGLA_RE = /[ঀ-৿]/;

/** SecureAI action → pill tone + label. The label always carries the meaning. */
function secureAiVerdict(decision: string | undefined): { tone: StatusTone; label: string } {
  switch ((decision ?? '').toLowerCase()) {
    case 'allow':
      return { tone: 'good', label: 'Allowed' };
    case 'block':
      return { tone: 'bad', label: 'Blocked' };
    case 'flag':
      return { tone: 'warn', label: 'Flagged' };
    case 'quarantine':
      return { tone: 'warn', label: 'Quarantined' };
    default:
      return { tone: 'neutral', label: humanize(decision) || 'Unknown' };
  }
}

/* ---------------------------------------------------------------------------
 * Page
 * ------------------------------------------------------------------------- */

export const IncidentsPage: React.FC = () => {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // New incident modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newDistrict, setNewDistrict] = useState('Sylhet');
  const [newCategory, setNewCategory] = useState('flooding');
  // No inputs for these today; kept exactly as the original payload sends them.
  const [newSeverity] = useState<'low' | 'medium' | 'high' | 'critical'>('high');
  const [newLat] = useState('24.8949');
  const [newLon] = useState('91.8687');
  const [secureAiCheck, setSecureAiCheck] = useState<{ decision?: string; threat?: string } | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [blockedNotice, setBlockedNotice] = useState(false);

  // Debounce + out-of-order protection for the live SecureAI check.
  const checkTimer = useRef<number | null>(null);
  const checkSeq = useRef(0);

  const loadIncidents = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const data = await incidentsApi.list();
      setIncidents(Array.isArray(data) ? data : []);
    } catch (err) {
      setLoadError(errorMessage(err, 'Could not load incidents.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIncidents();
  }, [loadIncidents]);

  useEffect(
    () => () => {
      if (checkTimer.current !== null) window.clearTimeout(checkTimer.current);
    },
    []
  );

  const filteredIncidents = useMemo(() => {
    let result = incidents;
    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          (i.district ?? '').toLowerCase().includes(q) ||
          i.id.toLowerCase().includes(q)
      );
    }
    if (categoryFilter !== 'all') {
      result = result.filter((i) => i.category.toLowerCase() === categoryFilter.toLowerCase());
    }
    if (severityFilter !== 'all') {
      result = result.filter((i) => i.severity.toLowerCase() === severityFilter.toLowerCase());
    }
    return result;
  }, [search, categoryFilter, severityFilter, incidents]);

  const clearFilters = () => {
    setSearch('');
    setCategoryFilter('all');
    setSeverityFilter('all');
  };

  const handleDescChange = (text: string) => {
    setNewDesc(text);
    setBlockedNotice(false);
    if (checkTimer.current !== null) window.clearTimeout(checkTimer.current);
    const seq = ++checkSeq.current;

    if (text.length > 5) {
      setIsChecking(true);
      checkTimer.current = window.setTimeout(async () => {
        try {
          const check = await secureAiApi.inspectPrompt(text);
          if (seq !== checkSeq.current) return; // a newer keystroke superseded this one
          setSecureAiCheck({ decision: check.decision, threat: check.threat_type });
        } catch {
          // Live check is advisory; the backend inspects again on submit.
        } finally {
          if (seq === checkSeq.current) setIsChecking(false);
        }
      }, 400);
    } else {
      setIsChecking(false);
      setSecureAiCheck(null);
    }
  };

  const resetForm = () => {
    if (checkTimer.current !== null) window.clearTimeout(checkTimer.current);
    checkSeq.current += 1;
    setNewTitle('');
    setNewDesc('');
    setSecureAiCheck(null);
    setIsChecking(false);
    setCreateError(null);
    setBlockedNotice(false);
  };

  const closeModal = useCallback(() => {
    setIsModalOpen(false);
    setCreateError(null);
    setBlockedNotice(false);
  }, []);

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (secureAiCheck?.decision === 'block') {
      setBlockedNotice(true);
      return;
    }
    setIsSubmitting(true);
    setCreateError(null);
    try {
      await incidentsApi.create({
        title: newTitle,
        description: newDesc,
        district: newDistrict,
        category: newCategory,
        severity: newSeverity,
        latitude: parseFloat(newLat) || 24.89,
        longitude: parseFloat(newLon) || 91.86,
        language: BANGLA_RE.test(newDesc) ? 'bn' : 'en',
        source: 'manual_intake',
        is_synthetic: true,
      });
      setIsModalOpen(false);
      resetForm();
      await loadIncidents();
    } catch (err) {
      setCreateError(errorMessage(err, 'The incident could not be registered.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const isBlocked = secureAiCheck?.decision === 'block';
  const descIsBangla = BANGLA_RE.test(newDesc);
  const titleIsBangla = BANGLA_RE.test(newTitle);

  const intakeButton = (
    <button type="button" onClick={() => setIsModalOpen(true)} className="btn btn-primary gap-2">
      <Plus className="h-4 w-4" aria-hidden="true" />
      <span>New Incident Intake</span>
    </button>
  );

  /* -- Section body ------------------------------------------------------ */

  let body: React.ReactNode;
  let flushBody = false;

  if (isLoading && incidents.length === 0) {
    body = <LoadingState label="Loading incidents…" />;
  } else if (loadError) {
    body = (
      <ErrorState
        title="Could not load incidents"
        reason={loadError}
        action={
          <button type="button" className="btn btn-secondary" onClick={loadIncidents}>
            Try again
          </button>
        }
      />
    );
  } else if (incidents.length === 0) {
    body = (
      <EmptyState
        title="No incidents recorded yet"
        description="Nothing has been reported through intake, and no seed data is loaded in the database. Register the first report to start tracking it here."
        action={intakeButton}
      />
    );
  } else if (filteredIncidents.length === 0) {
    body = (
      <EmptyState
        title="No incidents match these filters"
        description="No incident matches the current search, category and severity together. Clear the filters to see every incident."
        action={
          <button type="button" className="btn btn-secondary" onClick={clearFilters}>
            Clear filters
          </button>
        }
      />
    );
  } else {
    flushBody = true;
    body = (
      <div className="table-scroll max-h-[calc(100vh-300px)] min-h-[360px]">
        <table className="data-table data-table-roomy min-w-[860px]">
          <thead>
            <tr>
              <th className="pl-6!">Incident</th>
              <th>District</th>
              <th>Category</th>
              <th>Severity</th>
              <th>Status</th>
              <th className="pr-6! text-right">
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredIncidents.map((inc) => {
              const isFlagship = inc.id === FLAGSHIP_ID;
              return (
                <tr key={inc.id}>
                  <td className="pl-6! min-w-[320px]">
                    <div className="min-w-0 max-w-[560px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="text-base font-semibold leading-snug text-ink"
                          lang={BANGLA_RE.test(inc.title) ? 'bn' : undefined}
                        >
                          {inc.title}
                        </span>
                        {isFlagship && <Tag>Demo scenario</Tag>}
                      </div>
                      <div className="mt-0.5 font-mono text-sm text-ink-faint">{inc.id}</div>
                      {inc.description && (
                        <p
                          className="mt-1 truncate text-sm text-ink-muted"
                          title={inc.description}
                          lang={BANGLA_RE.test(inc.description) ? 'bn' : undefined}
                        >
                          {inc.description}
                        </p>
                      )}
                    </div>
                  </td>
                  <td className="whitespace-nowrap text-ink">
                    {inc.district || <span className="text-ink-faint">Not recorded</span>}
                  </td>
                  <td className="whitespace-nowrap text-ink-muted">{humanize(inc.category)}</td>
                  <td className="whitespace-nowrap">
                    <StatusPill tone={severityTone(inc.severity)} label={humanize(inc.severity)} />
                  </td>
                  <td className="whitespace-nowrap">
                    <StatusPill tone={incidentStatusTone(inc.status)} label={humanize(inc.status)} />
                  </td>
                  <td className="pr-6! text-right whitespace-nowrap">
                    <Link
                      to={`/incidents/${inc.id}`}
                      className={`btn ${isFlagship ? 'btn-primary' : 'btn-secondary'}`}
                      aria-label={`Investigate ${inc.id}`}
                    >
                      Investigate
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  const verdict = secureAiCheck ? secureAiVerdict(secureAiCheck.decision) : null;
  const threat =
    secureAiCheck?.threat && secureAiCheck.threat.toLowerCase() !== 'none'
      ? humanize(secureAiCheck.threat)
      : null;

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Monitor"
        title="Incidents"
        description="Reported infrastructure incidents across Bangladesh."
        actions={
          <>
            <AboutPopover title="About incidents">
              <p>
                Each incident is a field report of infrastructure damage, such as flooding, a
                damaged road or bridge, blocked drainage or a water supply failure. Open one with
                Investigate to see the agents' analysis and recommendation.
              </p>
              <p>
                Reports entered through intake are checked by SecureAI for prompt injection and
                other malicious input before they are stored. A blocked report cannot be
                registered.
              </p>
              <p>The incidents in this environment are synthetic demo data.</p>
            </AboutPopover>
            {intakeButton}
          </>
        }
      />

      <Section
        title="All incidents"
        description={
          loadError || (isLoading && incidents.length === 0)
            ? undefined
            : `${filteredIncidents.length} of ${incidents.length} incidents shown`
        }
        bodyClassName={flushBody ? 'p-0!' : ''}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-56 xl:w-72">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint"
                aria-hidden="true"
              />
              <input
                type="search"
                className="field pl-9"
                placeholder="Search by ID, district or title"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search incidents"
              />
            </div>
            <select
              className="field w-auto"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter by category"
            >
              <option value="all">All categories</option>
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <select
              className="field w-auto"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              aria-label="Filter by severity"
            >
              <option value="all">All severities</option>
              {SEVERITY_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        }
      >
        {body}
      </Section>

      {isModalOpen && (
        <Modal
          title="New incident intake"
          description="Reports are checked by SecureAI before they are stored."
          onClose={closeModal}
        >
          <form onSubmit={handleCreateIncident} className="flex flex-col gap-5">
            <div>
              <label className="field-label" htmlFor="intake-title">
                Title
              </label>
              <input
                id="intake-title"
                type="text"
                className="field"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Submerged culvert at Sunamganj bypass"
                lang={titleIsBangla ? 'bn' : undefined}
                required
              />
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <div>
                <label className="field-label" htmlFor="intake-district">
                  District
                </label>
                <input
                  id="intake-district"
                  type="text"
                  className="field"
                  value={newDistrict}
                  onChange={(e) => setNewDistrict(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="field-label" htmlFor="intake-category">
                  Category
                </label>
                <select
                  id="intake-category"
                  className="field"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                >
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="field-label" htmlFor="intake-desc">
                Report description (Bangla or English)
              </label>
              <textarea
                id="intake-desc"
                className="field min-h-[120px] resize-y"
                value={newDesc}
                onChange={(e) => handleDescChange(e.target.value)}
                rows={4}
                placeholder="Describe the damage, whether roads are passable, or the flood depth"
                lang={descIsBangla ? 'bn' : undefined}
                required
              />

              <div className="mt-3 flex min-h-[28px] flex-wrap items-center gap-2 text-sm" aria-live="polite">
                <span className="text-ink-muted">SecureAI check:</span>
                {verdict ? (
                  <>
                    <StatusPill tone={verdict.tone} label={verdict.label} />
                    {threat && <span className="text-ink-muted">{threat}</span>}
                    {isChecking && <span className="text-ink-faint">Re-checking…</span>}
                  </>
                ) : isChecking ? (
                  <span className="text-ink-faint">Checking…</span>
                ) : (
                  <span className="text-ink-faint">Runs once the description is longer than 5 characters.</span>
                )}
              </div>
            </div>

            {(isBlocked || blockedNotice) && (
              <div
                role="alert"
                className="rounded-lg border border-status-bad/40 bg-status-bad-soft px-4 py-3 text-sm text-ink"
              >
                SecureAI blocked this report: it looks like malicious input or a prompt injection.
                Rewrite the description as a plain damage report to register it.
              </div>
            )}

            {createError && (
              <ErrorState title="The incident was not registered" reason={createError} />
            )}

            <div className="flex flex-wrap justify-end gap-3 border-t border-line pt-5">
              <button type="button" onClick={closeModal} className="btn btn-ghost">
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || isBlocked}
                className="btn btn-primary"
              >
                {isSubmitting ? 'Registering…' : 'Register incident'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </PageContainer>
  );
};

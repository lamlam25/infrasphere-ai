import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import L from 'leaflet';
import { incidentsApi, dataSourcesApi, metricsApi, auditApi } from '../services/api';
import type { Incident, StationObservation } from '../types';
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
import { humanize, errorMessage } from '../lib/format';
import { LiveFeedsSection } from '../components/LiveFeedsSection';

/* ---------------------------------------------------------------------------
 * Types for the endpoints this page reads.
 * ------------------------------------------------------------------------- */

interface OverviewMetrics {
  incidents?: { total?: number; critical?: number; high?: number };
  agents?: { active?: number; total?: number; runs_circuit_broken?: number };
  stations?: { distinct_stations?: number };
}

interface AuditVerify {
  verified?: boolean;
  events_checked?: number;
}

type Loadable<T> =
  | { state: 'loading' }
  | { state: 'ok'; data: T }
  | { state: 'error'; reason: string };

/* ---------------------------------------------------------------------------
 * Display helpers — pure presentation.
 * ------------------------------------------------------------------------- */

const SEVERITY_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };

/** Escape a value before interpolating it into Leaflet popup HTML. */
function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Margin to danger level in metres: positive = above danger. */
function gaugeMargin(s: StationObservation): number {
  return s.level - s.danger_level;
}

function gaugeStatus(s: StationObservation): { tone: 'bad' | 'warn' | 'good'; label: string } {
  const m = gaugeMargin(s);
  if (m >= 0) return { tone: 'bad', label: 'Above danger' };
  if (m > -0.5) return { tone: 'warn', label: 'Near danger' };
  return { tone: 'good', label: 'Below danger' };
}

function marginText(s: StationObservation): string {
  const m = gaugeMargin(s);
  const unit = s.unit || 'm';
  return m >= 0 ? `+${m.toFixed(2)} ${unit} above` : `${Math.abs(m).toFixed(2)} ${unit} below`;
}

const pinIcon = (cls: string) =>
  L.divIcon({
    className: '',
    html: `<span class="map-pin ${cls}"></span>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  });

const WORKSPACES: { to: string; name: string; text: string }[] = [
  { to: '/secureai', name: 'SecureAI', text: 'Test incoming reports against prompt-injection and tool-misuse rules.' },
  { to: '/knowledge', name: 'Knowledge Grid', text: 'Ask questions of the operational guidelines and see the cited sources.' },
  { to: '/workforce', name: 'WorkforceOS', text: 'Match response teams and AI agents to an incident.' },
  { to: '/agentops', name: 'AgentOps', text: 'Watch agent runs, their limits and circuit breakers.' },
  { to: '/approvals', name: 'Approvals', text: 'Review AI recommendations that need a human decision.' },
  { to: '/audit', name: 'Audit', text: 'Check the hash-linked record of every recorded action.' },
];

/* ---------------------------------------------------------------------------
 * Page
 * ------------------------------------------------------------------------- */

export const OverviewPage: React.FC = () => {
  const [incidentsRes, setIncidentsRes] = useState<Loadable<Incident[]>>({ state: 'loading' });
  const [stationsRes, setStationsRes] = useState<Loadable<StationObservation[]>>({ state: 'loading' });
  const [metricsRes, setMetricsRes] = useState<Loadable<OverviewMetrics>>({ state: 'loading' });
  const [auditRes, setAuditRes] = useState<Loadable<AuditVerify>>({ state: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const navigate = useNavigate();

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  // Each endpoint loads independently so one failure does not blank the others.
  useEffect(() => {
    let cancelled = false;
    setIncidentsRes({ state: 'loading' });
    setStationsRes({ state: 'loading' });
    setMetricsRes({ state: 'loading' });
    setAuditRes({ state: 'loading' });

    Promise.allSettled([
      incidentsApi.list(),
      dataSourcesApi.listStations(),
      metricsApi.getOverview(),
      auditApi.verifyChain(),
    ]).then(([inc, stn, met, aud]) => {
      if (cancelled) return;
      setIncidentsRes(
        inc.status === 'fulfilled'
          ? { state: 'ok', data: Array.isArray(inc.value) ? inc.value : [] }
          : { state: 'error', reason: errorMessage(inc.reason, 'Could not load incidents.') }
      );
      setStationsRes(
        stn.status === 'fulfilled'
          ? { state: 'ok', data: Array.isArray(stn.value) ? stn.value : [] }
          : { state: 'error', reason: errorMessage(stn.reason, 'Could not load river gauge readings.') }
      );
      setMetricsRes(
        met.status === 'fulfilled'
          ? { state: 'ok', data: (met.value ?? {}) as OverviewMetrics }
          : { state: 'error', reason: errorMessage(met.reason, 'Could not load summary metrics.') }
      );
      setAuditRes(
        aud.status === 'fulfilled'
          ? { state: 'ok', data: (aud.value ?? {}) as AuditVerify }
          : { state: 'error', reason: errorMessage(aud.reason, 'Could not verify the audit chain.') }
      );
    });

    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const incidents = useMemo(
    () => (incidentsRes.state === 'ok' ? incidentsRes.data : []),
    [incidentsRes]
  );
  const stations = useMemo(
    () => (stationsRes.state === 'ok' ? stationsRes.data : []),
    [stationsRes]
  );
  const metrics = metricsRes.state === 'ok' ? metricsRes.data : null;

  /* -- Leaflet map ------------------------------------------------------- */

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    // Clean up an existing map instance or a dangling leaflet id (StrictMode double-init).
    if (mapInstanceRef.current) {
      try {
        mapInstanceRef.current.remove();
      } catch {
        // ignore
      }
      mapInstanceRef.current = null;
    }
    if ((container as any)._leaflet_id) {
      delete (container as any)._leaflet_id;
    }

    const map = L.map(container, {
      center: [23.85, 90.35],
      zoom: 7,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);

    mapInstanceRef.current = map;

    const criticalIcon = pinIcon('map-pin-bad');
    const incidentIcon = pinIcon('map-pin-warn');
    const gaugeIcon = pinIcon('map-pin-gauge');
    const gaugeBadIcon = pinIcon('map-pin-gauge-bad');

    incidents.forEach((inc) => {
      if (inc.latitude == null || inc.longitude == null) return;
      const isCritical = inc.severity === 'critical';
      L.marker([inc.latitude, inc.longitude], {
        icon: isCritical ? criticalIcon : incidentIcon,
        title: `${inc.id}: ${inc.title}`,
      })
        .addTo(map)
        .bindPopup(
          `<div style="max-width:240px">
            <div style="font-family:var(--font-mono);font-size:13px;opacity:.75">${esc(inc.id)}</div>
            <div style="font-weight:600;margin-top:2px">${esc(inc.title)}</div>
            <div style="margin-top:4px">${esc(inc.district ?? 'District not recorded')} · Severity: ${esc(humanize(inc.severity))}</div>
            <div style="margin-top:8px">
              <a href="#" class="map-popup-link js-incident-link" data-incident-id="${esc(inc.id)}">Open investigation &rarr;</a>
            </div>
          </div>`
        );
    });

    stations.forEach((stn) => {
      if (stn.latitude == null || stn.longitude == null) return;
      const status = gaugeStatus(stn);
      const unit = stn.unit || 'm';
      L.marker([stn.latitude, stn.longitude], {
        icon: status.tone === 'bad' ? gaugeBadIcon : gaugeIcon,
        title: stn.station_name,
      })
        .addTo(map)
        .bindPopup(
          `<div style="max-width:240px">
            <div style="font-weight:600">${esc(stn.station_name)}</div>
            <div style="opacity:.75">${esc(stn.district)} · river gauge</div>
            <div style="margin-top:6px">Water level: <strong>${esc(stn.level.toFixed(2))} ${esc(unit)}</strong></div>
            <div>Danger level: ${esc(stn.danger_level.toFixed(2))} ${esc(unit)}</div>
            <div style="margin-top:4px;font-weight:600">${esc(status.label)} (${esc(marginText(stn))})</div>
          </div>`
        );
    });

    // Route popup links through the SPA router instead of a full page reload.
    const handlePopupLink = (event: MouseEvent) => {
      const target = (event.target as HTMLElement)?.closest('.js-incident-link') as HTMLAnchorElement | null;
      if (!target) return;
      event.preventDefault();
      const incidentId = target.getAttribute('data-incident-id');
      if (incidentId) navigate(`/incidents/${incidentId}`);
    };
    container.addEventListener('click', handlePopupLink);

    const resize = () => map.invalidateSize();
    window.addEventListener('resize', resize);
    const timer1 = setTimeout(resize, 150);
    const timer2 = setTimeout(resize, 600);

    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
      window.removeEventListener('resize', resize);
      container.removeEventListener('click', handlePopupLink);
      if (mapInstanceRef.current) {
        try {
          mapInstanceRef.current.remove();
        } catch {
          // ignore
        }
        mapInstanceRef.current = null;
      }
    };
  }, [incidents, stations, navigate]);

  /* -- Derived view data ------------------------------------------------- */

  // Highest-severity incident drives the alert strip (derived from data, not pinned).
  const flagshipIncident = useMemo(() => {
    if (incidents.length === 0) return null;
    return [...incidents].sort(
      (a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0)
    )[0];
  }, [incidents]);

  const sortedStations = useMemo(
    () =>
      [...stations].sort((a, b) => {
        const aOver = gaugeMargin(a) >= 0 ? 1 : 0;
        const bOver = gaugeMargin(b) >= 0 ? 1 : 0;
        if (aOver !== bOver) return bOver - aOver;
        // Then closest to (or furthest above) danger first.
        return gaugeMargin(b) - gaugeMargin(a);
      }),
    [stations]
  );

  const aboveDangerCount = useMemo(
    () => stations.filter((s) => gaugeMargin(s) >= 0).length,
    [stations]
  );

  const incidentsOnMap = incidents.filter((i) => i.latitude != null && i.longitude != null).length;
  const gaugesOnMap = stations.filter((s) => s.latitude != null && s.longitude != null).length;

  const retryButton = (
    <button type="button" className="btn btn-secondary" onClick={reload}>
      Try again
    </button>
  );

  /* -- Stats ------------------------------------------------------------- */

  const highOrCritical =
    metrics?.incidents
      ? (metrics.incidents.critical ?? 0) + (metrics.incidents.high ?? 0)
      : incidents.filter((i) => i.severity === 'critical' || i.severity === 'high').length;

  const stats: { label: string; value: React.ReactNode; sub: string; loading: boolean }[] = [
    {
      label: 'Total incidents',
      loading: incidentsRes.state === 'loading' && metricsRes.state === 'loading',
      value:
        metrics?.incidents?.total ?? (incidentsRes.state === 'ok' ? incidents.length : '—'),
      sub:
        metrics?.incidents || incidentsRes.state === 'ok'
          ? `${highOrCritical} high or critical`
          : 'Incidents could not be loaded',
    },
    {
      label: 'River gauges',
      loading: stationsRes.state === 'loading',
      value:
        stationsRes.state === 'ok'
          ? stations.length
          : metrics?.stations?.distinct_stations ?? '—',
      sub:
        stationsRes.state === 'ok'
          ? `${aboveDangerCount} above danger level`
          : 'Gauge readings could not be loaded',
    },
    {
      label: 'Active agents',
      loading: metricsRes.state === 'loading',
      value: metrics?.agents?.active ?? '—',
      sub: metrics?.agents
        ? `${plural(metrics.agents.runs_circuit_broken ?? 0, 'run')} stopped by a circuit breaker`
        : 'Agent metrics could not be loaded',
    },
    {
      label: 'Audit chain',
      loading: auditRes.state === 'loading',
      value:
        auditRes.state === 'ok'
          ? auditRes.data.verified === true
            ? 'Intact'
            : auditRes.data.verified === false
              ? 'Broken'
              : 'Not verified'
          : 'Not verified',
      sub:
        auditRes.state === 'ok'
          ? typeof auditRes.data.events_checked === 'number'
            ? `${plural(auditRes.data.events_checked, 'event')} checked`
            : 'Verification returned no event count'
          : 'Verification request failed',
    },
  ];

  const auditBroken = auditRes.state === 'ok' && auditRes.data.verified === false;

  /* -- Render ------------------------------------------------------------ */

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Monitor"
        title="Overview"
        description="Where incidents are, which rivers are above danger level, and the state of agents and the audit chain."
        actions={
          <>
            <AboutPopover title="About this page">
              <p>
                Incidents and their locations come from the incident database. Most incidents in
                this deployment are synthetic demo data.
              </p>
              <p>
                River gauge readings are synthetic, modelled on the FFWC (Flood Forecasting and
                Warning Centre) feed. Real river discharge and rainfall from Open-Meteo are listed
                under "Live river and rain data". Only the latest reading per gauge is shown, compared with that gauge's
                danger level. "Near danger" means within 0.5 m below it.
              </p>
              <p>
                Map pins: round red is a critical incident, round amber any other incident,
                square teal a river gauge, square red a gauge above danger level.
              </p>
              <p>
                The audit chain is SHA-256 hash-linked: each event's hash includes the previous
                one, so editing any past event breaks the chain. "Intact" means the server
                re-checked every event on this page load.
              </p>
              <p>
                "Runs stopped by a circuit breaker" counts agent runs that ended because a
                breaker limit was hit. It is not the live state of each breaker; see AgentOps
                for that.
              </p>
            </AboutPopover>
            <Link to="/incidents" className="btn btn-secondary gap-2">
              <span>View incidents</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </>
        }
      />

      {/* Highest-severity incident: slim strip */}
      {flagshipIncident && (
        <AlertStrip
          tone={flagshipIncident.severity === 'critical' ? 'bad' : 'warn'}
          icon={<AlertTriangle className="h-5 w-5" aria-hidden="true" />}
          action={
            <Link to={`/incidents/${flagshipIncident.id}`} className="btn btn-primary gap-2 whitespace-nowrap">
              <span>Launch Investigation Cockpit</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          }
        >
          <p className="text-base leading-snug">
            <span className="font-semibold">{humanize(flagshipIncident.severity)}</span>
            <span className="text-ink-faint"> · </span>
            <span className="font-mono text-sm">{flagshipIncident.id}</span>
            <span className="text-ink-faint"> · </span>
            <span className="font-semibold">{flagshipIncident.title}</span>
            {flagshipIncident.district && (
              <span className="text-ink-muted"> — {flagshipIncident.district}</span>
            )}
          </p>
          {aboveDangerCount > 0 && (
            <p className="mt-0.5 text-sm text-ink-muted">
              {plural(aboveDangerCount, 'river gauge')} above danger level
            </p>
          )}
        </AlertStrip>
      )}

      {auditBroken && (
        <AlertStrip
          tone="bad"
          icon={<AlertTriangle className="h-5 w-5" aria-hidden="true" />}
          action={
            <Link to="/audit" className="btn btn-secondary">
              Open audit
            </Link>
          }
        >
          The audit chain failed verification. A recorded event may have been changed.
        </AlertStrip>
      )}

      {/* Four stats, one compact row */}
      <section className="panel grid grid-cols-2 lg:grid-cols-4" aria-label="Summary">
        {stats.map((stat, i) => (
          <div
            key={stat.label}
            className={`min-w-0 px-6 py-5 ${i % 2 === 1 ? 'border-l border-line' : ''} ${
              i >= 2 ? 'border-t border-line lg:border-t-0' : ''
            } ${i === 2 ? 'lg:border-l' : ''}`}
          >
            <div className="eyebrow mb-2">{stat.label}</div>
            {stat.loading ? (
              <>
                <div className="h-9 w-20 animate-pulse rounded-md bg-surface-raised" aria-hidden="true" />
                <p className="meta-text mt-2">Loading…</p>
              </>
            ) : (
              <>
                <div className="stat-value truncate">{stat.value}</div>
                <p className="meta-text mt-1">{stat.sub}</p>
              </>
            )}
          </div>
        ))}
      </section>

      {(metricsRes.state === 'error' || auditRes.state === 'error') && (
        <ErrorState
          title="Some summary figures are missing"
          reason={[
            metricsRes.state === 'error' ? `Metrics: ${metricsRes.reason}` : null,
            auditRes.state === 'error' ? `Audit verification: ${auditRes.reason}` : null,
          ]
            .filter(Boolean)
            .join(' ')}
          action={retryButton}
        />
      )}

      {/* Map + river gauges */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
        <Section
          title="Incident and river gauge map"
          className="min-w-0"
          description={
            incidentsRes.state === 'ok' && stationsRes.state === 'ok'
              ? `${plural(incidentsOnMap, 'incident')} and ${plural(gaugesOnMap, 'gauge')} with a known location`
              : undefined
          }
          bodyClassName="flex flex-col gap-4"
        >
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-muted" aria-label="Map legend">
            <li className="flex items-center gap-2">
              <span className="map-pin map-pin-bad" aria-hidden="true" />
              Critical incident
            </li>
            <li className="flex items-center gap-2">
              <span className="map-pin map-pin-warn" aria-hidden="true" />
              Incident
            </li>
            <li className="flex items-center gap-2">
              <span className="map-pin map-pin-gauge" aria-hidden="true" />
              River gauge
            </li>
            <li className="flex items-center gap-2">
              <span className="map-pin map-pin-gauge-bad" aria-hidden="true" />
              Gauge above danger
            </li>
          </ul>
          {incidentsRes.state === 'error' && (
            <ErrorState
              title="Incident pins are missing"
              reason={incidentsRes.reason}
              action={retryButton}
            />
          )}
          {incidentsRes.state === 'ok' && incidents.length === 0 && (
            <p className="meta-text">
              No incidents are recorded yet, so the map shows river gauges only. Log one from{' '}
              <Link to="/incidents" className="link">
                Incidents
              </Link>
              .
            </p>
          )}
          <div className="relative h-[420px] overflow-hidden rounded-lg border border-line lg:h-[600px]">
            <div ref={mapContainerRef} className="absolute inset-0 z-0" />
            {(incidentsRes.state === 'loading' || stationsRes.state === 'loading') && (
              <div className="pointer-events-none absolute inset-x-0 top-3 z-[500] flex justify-center">
                <span className="panel-flat px-3 py-1.5 text-sm text-ink-muted">Loading map data…</span>
              </div>
            )}
          </div>
        </Section>

        <Section
          title="River gauges"
          className="min-w-0"
          description={
            stationsRes.state === 'ok'
              ? `${plural(stations.length, 'gauge')} · ${aboveDangerCount} above danger`
              : 'FFWC water levels against danger level'
          }
          bodyClassName="max-h-[420px] overflow-y-auto p-0 lg:max-h-[600px]"
        >
          {stationsRes.state === 'loading' ? (
            <LoadingState label="Loading gauge readings…" />
          ) : stationsRes.state === 'error' ? (
            <div className="p-5">
              <ErrorState title="Could not load river gauges" reason={stationsRes.reason} action={retryButton} />
            </div>
          ) : sortedStations.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No gauge readings yet"
                description="The FFWC river gauge feed has not stored any readings. They appear here once the gauge ingest has run; check again later."
                action={retryButton}
              />
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {sortedStations.map((stn) => {
                const status = gaugeStatus(stn);
                const unit = stn.unit || 'm';
                return (
                  <li key={stn.id} className="flex items-start justify-between gap-3 px-6 py-4">
                    <div className="min-w-0">
                      <div className="truncate text-base font-semibold text-ink">{stn.station_name}</div>
                      <div className="text-sm text-ink-muted">{stn.district}</div>
                      <div className="mt-2">
                        <StatusPill tone={status.tone} label={status.label} />
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-base font-semibold tabular-nums text-ink">
                        {stn.level.toFixed(2)} {unit}
                      </div>
                      <div className="font-mono text-sm tabular-nums text-ink-muted">
                        danger {stn.danger_level.toFixed(2)} {unit}
                      </div>
                      <div
                        className={`mt-1 text-sm font-medium tabular-nums ${
                          status.tone === 'bad' ? 'text-status-bad' : 'text-ink-muted'
                        }`}
                      >
                        {marginText(stn)}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </div>

      {/* Real readings from public feeds */}
      <LiveFeedsSection />

      {/* Other workspaces */}
      <Section title="Other workspaces" bodyClassName="p-0">
        <ul className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-y-0">
          {WORKSPACES.map((ws, i) => (
            <li
              key={ws.to}
              className={`border-line ${i >= 2 ? 'md:border-t' : ''} ${i % 2 === 1 ? 'md:border-l' : ''}`}
            >
              <Link
                to={ws.to}
                className="group flex items-center justify-between gap-4 px-6 py-4 transition-colors hover:bg-surface-raised"
              >
                <span className="min-w-0">
                  <span className="block text-base font-semibold text-ink group-hover:text-accent">
                    {ws.name}
                  </span>
                  <span className="block text-sm text-ink-muted">{ws.text}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-ink-faint group-hover:text-accent" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </Section>
    </PageContainer>
  );
};

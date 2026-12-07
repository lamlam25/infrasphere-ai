import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { LogOut, Droplets, AlertTriangle, ChevronDown, UserCheck } from 'lucide-react';
import { dataSourcesApi } from '../services/api';
import { StationObservation } from '../types';

const DEMO_TOOLTIP =
  'Sandbox environment. Station telemetry, incidents and documents are synthetic demo data seeded for this deployment, not live FFWC or OSM feeds.';

/**
 * The gauge we headline is the one station closest to its danger level, so
 * the bar always reflects the most urgent reading on record.
 */
function pickHeadlineStation(stations: StationObservation[]): StationObservation | null {
  if (stations.length === 0) return null;

  const ranked = [...stations].sort((a, b) => {
    const aMargin = a.danger_level - a.level;
    const bMargin = b.danger_level - b.level;
    return aMargin - bMargin;
  });

  return ranked[0];
}

export const Header: React.FC = () => {
  const { user, logout } = useAuth();
  const [stations, setStations] = useState<StationObservation[]>([]);
  const [gaugeError, setGaugeError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const data = await dataSourcesApi.listStations();
        if (!cancelled) {
          setStations(Array.isArray(data) ? data : []);
          setGaugeError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setStations([]);
          setGaugeError(err instanceof Error ? err.message : 'Station telemetry unavailable');
        }
      }
    };

    load();
    const timer = window.setInterval(load, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const station = pickHeadlineStation(stations);
  const above = station ? station.level >= station.danger_level : false;
  const margin = station ? station.level - station.danger_level : 0;

  const gaugeTone = above ? 'text-status-bad' : margin > -0.5 ? 'text-status-warn' : 'text-ink';

  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-line bg-surface">
      <div className="flex min-h-16 items-center justify-between gap-4 px-5 py-2.5 lg:px-7">
        {/* Left: demo chip + live gauge */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <span
            className="pill pill-warn shrink-0"
            title={DEMO_TOOLTIP}
            aria-label={`Demo data. ${DEMO_TOOLTIP}`}
          >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Demo data
          </span>

          <span className="hidden h-7 w-px bg-line md:block" aria-hidden="true" />

          {station && (
            <div className="flex min-w-0 items-center gap-2.5">
              <Droplets
                className={`h-4 w-4 shrink-0 ${above ? 'text-status-bad' : 'text-accent'}`}
                aria-hidden="true"
              />
              <p className="min-w-0 text-sm text-ink-muted">
                <span className="font-semibold text-ink">{station.district}</span>
                <span className="mx-1.5 text-ink-faint" aria-hidden="true">
                  ·
                </span>
                <span className={`font-mono font-semibold tabular-nums ${gaugeTone}`}>
                  {station.level.toFixed(2)} {station.unit}
                </span>
                <span className="mx-1.5 text-ink-faint" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">
                  {above
                    ? `${Math.abs(margin).toFixed(2)} ${station.unit} above danger level`
                    : `${Math.abs(margin).toFixed(2)} ${station.unit} below danger level`}
                </span>
              </p>
            </div>
          )}

          {!station && !gaugeError && (
            <p className="hidden text-sm text-ink-faint md:block">No station telemetry recorded</p>
          )}

          {gaugeError && (
            <p className="hidden truncate text-sm text-status-bad md:block" title={gaugeError}>
              Gauge unavailable
            </p>
          )}
        </div>

        {/* Right: user menu */}
        <div className="flex shrink-0 items-center gap-2">
          {user && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className="btn btn-ghost h-11 gap-2.5 px-3"
              >
                <span className="hidden text-left leading-tight sm:block">
                  <span className="block text-sm font-semibold text-ink">{user.full_name}</span>
                  <span className="block text-xs text-ink-faint">{user.email}</span>
                </span>
                <span className="pill pill-neutral capitalize">{user.role}</span>
                <ChevronDown
                  className={`h-4 w-4 text-ink-faint transition-transform ${menuOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>

              {menuOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close menu"
                    className="fixed inset-0 z-10 cursor-default"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div
                    role="menu"
                    className="panel absolute right-0 top-[52px] z-20 w-72 overflow-hidden p-0 shadow-raised"
                  >
                    <div className="border-b border-line px-4 py-3">
                      <p className="text-sm font-semibold text-ink">{user.full_name}</p>
                      <p className="text-xs text-ink-muted">{user.email}</p>
                    </div>

                    <div className="px-4 py-3">
                      <div className="eyebrow mb-2 flex items-center gap-1.5">
                        <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Demo role
                      </div>
                      <p className="meta-text mb-3">
                        Switch the active demo role to preview role-based access.
                      </p>
                      <DemoRoleSwitcher onSelect={() => setMenuOpen(false)} />
                    </div>

                    <div className="border-t border-line p-3">
                      <button type="button" onClick={logout} className="btn btn-secondary w-full">
                        <LogOut className="h-4 w-4" aria-hidden="true" />
                        Sign out
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};

/**
 * Demo-only role switch. Lives inside the user menu so the sidebar stays a
 * pure navigation surface.
 */
const DemoRoleSwitcher: React.FC<{ onSelect: () => void }> = ({ onSelect }) => {
  const { user, switchUser } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);

  const roles: Array<'manager' | 'analyst' | 'admin'> = ['manager', 'analyst', 'admin'];

  const pick = async (role: 'manager' | 'analyst' | 'admin') => {
    setBusy(role);
    try {
      await switchUser(role);
      onSelect();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid grid-cols-3 gap-2">
      {roles.map((role) => {
        const active = user?.role === role;
        return (
          <button
            key={role}
            type="button"
            disabled={busy !== null}
            onClick={() => pick(role)}
            className={`btn ${active ? 'btn-primary' : 'btn-secondary'} px-2 text-xs capitalize`}
          >
            {busy === role ? '…' : role}
          </button>
        );
      })}
    </div>
  );
};

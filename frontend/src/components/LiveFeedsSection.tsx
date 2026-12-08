import React, { useCallback, useEffect, useState } from 'react';
import { dataSourcesApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import type { LiveFeeds, LiveReading } from '../types';
import { Section, StatusPill, LoadingState, EmptyState, ErrorState } from './ui';
import { errorMessage, formatDateTime } from '../lib/format';

const FEED_LABEL: Record<string, string> = {
  river_discharge: 'River discharge',
  rainfall: 'Rainfall forecast',
  gdacs: 'GDACS disaster alerts',
};

function formatValue(r: LiveReading): string {
  const unit = r.unit === 'm3/s' ? 'm³/s' : r.unit;
  const digits = r.value >= 100 ? 0 : 1;
  return `${r.value.toLocaleString(undefined, { maximumFractionDigits: digits })} ${unit}`;
}

/** Real readings from public feeds, next to the synthetic gauge data. */
export const LiveFeedsSection: React.FC = () => {
  const { user } = useAuth();
  const canRefresh = user?.role === 'manager' || user?.role === 'admin';
  const [data, setData] = useState<LiveFeeds | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await dataSourcesApi.listLive());
    } catch (err) {
      setError(errorMessage(err, 'Could not load live readings.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await dataSourcesApi.refreshLive();
      await load();
    } catch (err) {
      setError(errorMessage(err, 'The live feeds could not be refreshed.'));
    } finally {
      setRefreshing(false);
    }
  };

  const failed = Object.entries(data?.refresh ?? {}).filter(([, r]) => !r.ok);
  const lastRun = Object.values(data?.refresh ?? {})
    .map((r) => r.at)
    .sort()
    .pop();

  return (
    <Section
      title="Live river and rain data"
      description={
        lastRun
          ? `Real readings from Open-Meteo, updated every 3 hours. Last refresh ${formatDateTime(lastRun)}.`
          : 'Real readings from Open-Meteo, updated every 3 hours.'
      }
      actions={
        canRefresh ? (
          <button type="button" className="btn btn-secondary" onClick={refresh} disabled={refreshing}>
            {refreshing ? 'Refreshing…' : 'Refresh now'}
          </button>
        ) : undefined
      }
      bodyClassName="p-0"
    >
      {error && (
        <div className="p-5">
          <ErrorState title="Live data is unavailable" reason={error} />
        </div>
      )}
      {failed.length > 0 && (
        <p className="border-b border-line px-6 py-3 text-sm text-status-warn">
          Last refresh failed for {failed.map(([name]) => FEED_LABEL[name] ?? name).join(', ')}. Older
          readings are still shown.
        </p>
      )}
      {loading && !data ? (
        <LoadingState label="Loading live readings…" />
      ) : data && data.readings.length === 0 ? (
        <div className="p-5">
          <EmptyState
            title="No live readings yet"
            description={
              data.enabled
                ? 'The first refresh runs a few seconds after the server starts. Check again shortly, or press Refresh now.'
                : 'Live feeds are turned off on this server. Set LIVE_FEEDS_ENABLED=true to fetch real river and rain data.'
            }
          />
        </div>
      ) : data ? (
        <div className="overflow-x-auto">
          <table className="data-table data-table-roomy min-w-[680px]">
            <thead>
              <tr>
                <th>Reading</th>
                <th>District</th>
                <th style={{ textAlign: 'right' }}>Value</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {data.readings.map((r) => (
                <tr key={r.station_id}>
                  <td>
                    <div className="text-base font-semibold text-ink">{r.name}</div>
                    <div className="mt-1">
                      <StatusPill
                        tone="accent"
                        label={r.kind === 'river_discharge' ? 'Live · modelled' : 'Live · forecast'}
                      />
                    </div>
                  </td>
                  <td className="text-ink-muted">{r.district}</td>
                  <td className="text-right font-mono tabular-nums text-ink">{formatValue(r)}</td>
                  <td className="text-sm text-ink-muted">{formatDateTime(r.recorded_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-line px-6 py-3 text-sm text-ink-muted">
            River discharge comes from the GloFAS model, not a measured water level, so it has no
            danger level. The rainfall forecast feeds the Risk agent. Official FFWC gauge levels need a
            BWDB account.
          </p>
        </div>
      ) : null}
    </Section>
  );
};

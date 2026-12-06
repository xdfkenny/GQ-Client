import type { LiveFeed, Status } from "@/lib/status";
import { formatAgeEs } from "@/lib/format";

interface Args {
  error: string | null;
  status: Status | null;
  liveFeed: LiveFeed | null;
  lastStatusAt: number | null;
  lastFeedAt: number | null;
  nowMs: number;
  isDrill: boolean;
  homeEewGate: boolean;
  liveQuakeCount: number;
  cinematicMode: boolean;
  cinemaPausedUntil: number;
}

export interface Telemetry {
  isConnected: boolean;
  dotStateClass: string;
  stationsLabel: string;
  detectorLabel: string;
  freshnessSec: number | null;
  httpAgeSec: number | null;
  isStale: boolean;
  isOffline: boolean;
  isDegraded: boolean;
  hasTopStrip: boolean;
  isCinemaPaused: boolean;
  freshnessText: string;
}

/** Connection health, top-bar labels and the "datos desactualizados" banner state. */
export function useTelemetry({
  error,
  status,
  liveFeed,
  lastStatusAt,
  lastFeedAt,
  nowMs,
  isDrill,
  homeEewGate,
  liveQuakeCount,
  cinematicMode,
  cinemaPausedUntil,
}: Args): Telemetry {
  const isConnected = !error || !!liveFeed?.connected;
  const dotStateClass = isDrill
    ? "is-drill"
    : homeEewGate || liveQuakeCount > 0
      ? "is-alert"
      : isConnected && (status !== null || !!liveFeed?.connected)
        ? "is-online"
        : "is-offline";

  const activeCount = liveFeed?.connected ? liveFeed.active_stations : (status?.stations_with_data ?? 0);
  const totalCount =
    liveFeed?.connected && liveFeed.station_count > 0 ? liveFeed.station_count : (status?.stations ?? 0);
  const stationsLabel = status || liveFeed?.connected ? `${activeCount}/${totalCount} est.` : "— est.";
  const detectorLabel = liveFeed?.connected
    ? "GQ Live · 38000"
    : status
      ? status.detector
        ? "Motor nativo"
        : "Motor Python"
      : "Sin telemetría";

  const latestUpdateAt = Math.max(lastStatusAt ?? 0, lastFeedAt ?? 0);
  const freshnessSec = latestUpdateAt > 0 ? Math.max(0, Math.floor((nowMs - latestUpdateAt) / 1000)) : null;
  const httpAgeSec = lastStatusAt !== null ? Math.max(0, Math.floor((nowMs - lastStatusAt) / 1000)) : null;
  const isStale = freshnessSec !== null && freshnessSec > 15;
  const isOffline = !!error && !liveFeed?.connected;
  const isDegraded = isOffline || isStale;
  const hasTopStrip = isDrill || isDegraded;
  const isCinemaPaused = cinematicMode && nowMs < cinemaPausedUntil && !homeEewGate;

  return {
    isConnected,
    dotStateClass,
    stationsLabel,
    detectorLabel,
    freshnessSec,
    httpAgeSec,
    isStale,
    isOffline,
    isDegraded,
    hasTopStrip,
    isCinemaPaused,
    freshnessText: formatAgeEs(freshnessSec ?? 0),
  };
}

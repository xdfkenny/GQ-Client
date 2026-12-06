import { formatAgeEs, formatClock24 } from "@/lib/format";

interface Props {
  nowMs: number;
  httpAgeSec: number | null;
  error: string | null;
  isStale: boolean;
  lastStatusAt: number | null;
  freshnessSec: number | null;
  liveConnected: boolean;
  cinematicMode: boolean;
  cinemaTargetLabel: string | null;
}

/** Bottom-right clock bar: local time, HTTP / GQ lights and data freshness. */
export function StatusClockBar({
  nowMs,
  httpAgeSec,
  error,
  isStale,
  lastStatusAt,
  freshnessSec,
  liveConnected,
  cinematicMode,
  cinemaTargetLabel,
}: Props) {
  return (
    <div className="status-clock-bar" title="Hora local y estado de telemetría">
      <span className="clock-24h">{formatClock24(nowMs)}</span>
      <span className="status-sep" />
      <span
        className="status-light-wrap"
        title={
          httpAgeSec === null
            ? "HTTP sin respuesta aún"
            : error
              ? `HTTP sin conexión (${error})`
              : `HTTP en vivo · ${formatAgeEs(httpAgeSec)}`
        }
      >
        <span
          className={`status-light ${error ? "is-down" : isStale ? "is-stale" : lastStatusAt ? "is-live" : "is-idle"}`}
        />
        <span>HTTP</span>
      </span>
      <span
        className="status-light-wrap"
        title={liveConnected ? "GlobalQuake stream v15 en vivo (:38000)" : "Stream GlobalQuake desconectado"}
      >
        <span className={`status-light ${liveConnected ? "is-live" : "is-down"}`} />
        <span>GQ</span>
      </span>
      {freshnessSec !== null && <span className="freshness-txt">{formatAgeEs(freshnessSec)}</span>}
      {cinematicMode && cinemaTargetLabel && (
        <span className="cinema-hud-tag" title="Enfoque actual del modo cinemático">
          {cinemaTargetLabel}
        </span>
      )}
    </div>
  );
}

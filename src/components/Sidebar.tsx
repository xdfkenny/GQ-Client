import { IconPlay, IconSearch, IconSliders } from "@/components/icons";
import { estimateShaking } from "@/domain/shaking";
import { mmiRoman, mmiStyle } from "@/domain/mmi";
import type { SidebarRow } from "@/hooks/useArchiveQuakes";
import { formatClock24, formatQuakeTime, sourceMetaEs } from "@/lib/format";
import { gcdKm } from "@/lib/geo";
import type { Quake } from "@/lib/status";

interface Props {
  scope: "local" | "all";
  onScopeChange: (scope: "local" | "all") => void;
  allCount: number;
  localCount: number;
  minMagFilter: number;
  onMinMagChange: (value: number) => void;
  rows: SidebarRow[];
  visibleCount: number;
  validCount: number;
  isConnected: boolean;
  discoveryNote: string | null;
  discovering: boolean;
  server: string;
  maxKm: number;
  homeLat: number;
  homeLon: number;
  selectedQuakeId: string | null;
  lastStatusAt: number | null;
  onSelectQuake: (quake: Quake, id: string) => void;
  onDiscover: () => void;
  onOpenSettings: () => void;
  onStartDrill: () => void;
  onResetFilters: () => void;
}

/** Right sidebar: scope tabs, magnitude filter and the archived quake list. */
export function Sidebar({
  scope,
  onScopeChange,
  allCount,
  localCount,
  minMagFilter,
  onMinMagChange,
  rows,
  visibleCount,
  validCount,
  isConnected,
  discoveryNote,
  discovering,
  server,
  maxKm,
  homeLat,
  homeLon,
  selectedQuakeId,
  lastStatusAt,
  onSelectQuake,
  onDiscover,
  onOpenSettings,
  onStartDrill,
  onResetFilters,
}: Props) {
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <h2>Sismos recientes</h2>
        <div className="scope-tabs" role="tablist" aria-label="Filtro de sismos">
          <button
            type="button"
            role="tab"
            aria-selected={scope === "all"}
            className={"scope-tab" + (scope === "all" ? " is-active" : "")}
            onClick={() => onScopeChange("all")}
          >
            Todos ({allCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === "local"}
            className={"scope-tab" + (scope === "local" ? " is-active" : "")}
            onClick={() => onScopeChange("local")}
            title={`Sismos dentro de ${maxKm} km de casa`}
          >
            En radio ({localCount})
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div className="mag-filters" role="group" aria-label="Magnitud mínima">
          {[0, 2.5, 4.0].map((m) => (
            <button
              key={m}
              type="button"
              className={"mag-pill" + (minMagFilter === m ? " is-active" : "")}
              onClick={() => onMinMagChange(m)}
            >
              {m === 0 ? "Todas" : `M${m.toFixed(1)}+`}
            </button>
          ))}
        </div>
        {(minMagFilter > 0 || scope === "local") && <span className="filtered-badge">Filtrado</span>}
      </div>

      <div className="quake-list">
        {rows.map((entry) => {
          if (entry.type === "day") {
            return (
              <div key={`day-${entry.label}`} className="day-header">
                {entry.label}
              </div>
            );
          }
          const q = entry.quake;
          const id = entry.id;
          const depth = Number.isFinite(q.depth) ? Math.max(q.depth, 1) : 10;
          // GlobalQuake/JQuake list badges show the strongest shaking the event
          // produces (at the epicentre), not the home MMI: a distant M2 quake
          // still gets a coloured badge.
          const shaking = estimateShaking(
            { lat: q.lat, lon: q.lon },
            { lat: q.lat, lon: q.lon },
            depth,
            q.magnitude,
          );
          const chipStyle = mmiStyle(shaking.mmi);
          const src = sourceMetaEs(q.source);
          const isSelected = selectedQuakeId === id;
          return (
            <button
              type="button"
              key={id}
              className={"quake-row" + (isSelected ? " is-selected" : "")}
              onClick={() => onSelectQuake(q, id)}
            >
              <span
                className="mmi-row-chip"
                style={{ backgroundColor: chipStyle.bg, color: chipStyle.fg }}
                title={`Intensidad máxima estimada: ${mmiRoman(shaking.mmi)} (${chipStyle.labelEs})`}
              >
                {mmiRoman(shaking.mmi)}
              </span>
              <div className="quake-text">
                <div className="quake-top">
                  <span className="quake-region">{q.region ?? q.source ?? "—"}</span>
                </div>
                <div className="quake-meta">
                  <span>{formatQuakeTime(q.origin)}</span>
                  <span>· {Math.round(gcdKm(homeLat, homeLon, q.lat, q.lon))} km</span>
                  <span>· {Number.isFinite(q.depth) ? `${Math.round(q.depth)} km` : "—"}</span>
                </div>
              </div>
              <div className="quake-right">
                <span className="quake-mag-val">M {q.magnitude.toFixed(1)}</span>
                <span className={`quake-source ${src.official ? "is-official" : ""}`}>{src.tag}</span>
              </div>
            </button>
          );
        })}

        {validCount === 0 && !isConnected && (
          <div className="empty-card">
            <div className="empty-title">Sin conexión con el proxy</div>
            <div className="empty-sub">
              No se pudo consultar <code>{server}</code>. Verifica que <code>gqproxy</code> esté encendido.
            </div>
            {discoveryNote && <div className="empty-note">{discoveryNote}</div>}
            <div className="empty-actions">
              <button type="button" className="btn-primary" onClick={onDiscover} disabled={discovering}>
                <IconSearch />
                <span>{discovering ? "Buscando en LAN…" : "Buscar proxy en LAN"}</span>
              </button>
              <button type="button" className="ghost" onClick={onOpenSettings}>
                <IconSliders />
                <span>Abrir ajustes</span>
              </button>
              <button type="button" className="ghost" onClick={onStartDrill}>
                <IconPlay />
                <span>Probar simulación (T)</span>
              </button>
            </div>
          </div>
        )}

        {visibleCount === 0 && isConnected && (allCount > 0 || validCount > 0) && (
          <div className="empty-card">
            <div className="empty-title">Sin sismos con este filtro</div>
            <div className="empty-sub">
              Última consulta: {lastStatusAt ? formatClock24(lastStatusAt) : "—"}.
            </div>
            <div className="empty-actions">
              <button type="button" className="ghost" onClick={onResetFilters}>
                Mostrar todos
              </button>
            </div>
          </div>
        )}

        {validCount === 0 && isConnected && (
          <div className="empty">
            Sin sismos registrados · actualizado {lastStatusAt ? formatClock24(lastStatusAt) : "ahora"}.
          </div>
        )}
      </div>

      <div className="sidebar-hint">
        <b>T</b> simulacro · <b>C</b> cinemático · <b>S</b> audio · <b>H</b> casa · <b>L</b> leyenda
      </div>
    </aside>
  );
}

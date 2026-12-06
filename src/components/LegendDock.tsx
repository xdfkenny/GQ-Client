import { MMI_LEGEND, STATION_LEGEND } from "@/lib/staticData";

interface Props {
  open: boolean;
  onToggle: () => void;
}

/** Bottom-left legend dock with station, wavefront and MMI keys. */
export function LegendDock({ open, onToggle }: Props) {
  return (
    <div className="legend-dock">
      <button
        type="button"
        className="legend-toggle"
        onClick={onToggle}
        aria-expanded={open}
        title="Mostrar u ocultar leyenda (L)"
      >
        <span>Leyenda</span>
        <span className="legend-chevron">{open ? "▾" : "▸"}</span>
      </button>

      {open && (
        <div className="map-legend" aria-label="Leyenda sísmica y de estaciones">
          <div className="legend-row">
            <span className="legend-title">Est.</span>
            {STATION_LEGEND.map((item) => (
              <span key={item.label} className="legend-chip">
                <span className="legend-tri" style={{ backgroundColor: item.color }} />
                {item.label}
              </span>
            ))}
          </div>
          <div className="legend-row legend-waves">
            <span className="legend-chip">
              <span className="legend-line is-p" />
              Onda P
            </span>
            <span className="legend-chip">
              <span className="legend-line is-s" />
              Onda S
            </span>
            <span className="legend-chip">
              <span className="legend-x-mark" aria-hidden="true">
                ✕
              </span>
              Epicentro
            </span>
            <span className="legend-chip">
              <span className="legend-home-dot" />
              Tú
            </span>
          </div>
          <div className="legend-row legend-mmi-row">
            <span className="legend-title">MMI</span>
            {MMI_LEGEND.map((item) => (
              <span
                key={item.label}
                className="legend-mmi-chip"
                style={{ backgroundColor: item.bg, color: item.fg }}
                title={`MMI ${item.label}: ${item.labelEs}`}
              >
                {item.label}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

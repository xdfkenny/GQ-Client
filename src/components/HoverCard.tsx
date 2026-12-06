import { gcdKm } from "@/lib/geo";
import type { HoverRegion, StationHover } from "@/lib/regionMap";

interface Props {
  hover: HoverRegion | null;
  stationHover: StationHover | null;
  belowStrip: boolean;
  homeLat: number;
  homeLon: number;
}

/** Cursor-following card for station / region hover. */
export function HoverCard({ hover, stationHover, belowStrip, homeLat, homeLon }: Props) {
  if (!stationHover && !hover) return null;

  return (
    <div className={`hover-card${belowStrip ? " below-strip" : ""}`}>
      {stationHover ? (
        <>
          <div className="hover-top">
            <span className="hover-name">{stationHover.code}</span>
            <span className={`hover-iso ${stationHover.eventMode ? "is-event" : ""}`}>
              {stationHover.eventMode ? "EVENTO" : stationHover.hasData ? "EN LÍNEA" : "SIN DATOS"}
            </span>
          </div>
          <div className="hover-meta">Ratio STA/LTA {stationHover.ratio.toFixed(2)}</div>
        </>
      ) : (
        hover && (
          <>
            <div className="hover-top">
              <span className="hover-name">{hover.name || "—"}</span>
              {hover.iso && <span className="hover-iso">{hover.iso}</span>}
            </div>
            <div className="hover-meta">
              {hover.lngLat && `${gcdKm(homeLat, homeLon, hover.lngLat.lat, hover.lngLat.lon).toFixed(0)} km de casa`}
              {hover.intensity && ` · ${hover.intensity}`}
            </div>
          </>
        )
      )}
    </div>
  );
}

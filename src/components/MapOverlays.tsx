import { IconAlert, IconCrosshair, IconFlask, IconGlobe } from "@/components/icons";
import { formatAgeEs } from "@/lib/format";

interface DrillBandProps {
  isDrill: boolean;
}

/** Top band that marks the whole UI as a simulation. */
export function DrillBand({ isDrill }: DrillBandProps) {
  if (!isDrill) return null;
  return (
    <div className="drill-top-band" role="status">
      <IconFlask />
      <span>SIMULACRO — esto no es un sismo real · Esc o Detener para finalizar</span>
    </div>
  );
}

interface DegradedBannerProps {
  isDrill: boolean;
  isDegraded: boolean;
  isOffline: boolean;
  freshnessSec: number | null;
  discovering: boolean;
  onRetry: () => void;
}

/** Offline / stale-data banner with a LAN retry action. */
export function DegradedBanner({
  isDrill,
  isDegraded,
  isOffline,
  freshnessSec,
  discovering,
  onRetry,
}: DegradedBannerProps) {
  if (isDrill || !isDegraded) return null;
  return (
    <div className="degraded-banner" role="status">
      <IconAlert />
      <span>
        {isOffline
          ? `Sin conexión con el proxy${freshnessSec !== null ? ` — último dato ${formatAgeEs(freshnessSec)}` : ""}`
          : `Datos desactualizados — ${formatAgeEs(freshnessSec ?? 0)}`}
      </span>
      <button type="button" className="degraded-action" onClick={onRetry} disabled={discovering}>
        {discovering ? "Buscando…" : "Reintentar"}
      </button>
    </div>
  );
}

interface ViewSwitcherProps {
  mapReady: boolean;
  onWorld: () => void;
  onHome: () => void;
}

/** Mundo / Casa quick camera buttons. */
export function ViewSwitcher({ mapReady, onWorld, onHome }: ViewSwitcherProps) {
  if (!mapReady) return null;
  return (
    <div className="view-switcher">
      <button type="button" className="view-btn" onClick={onWorld} title="Vista global del mapa sísmico (W)">
        <IconGlobe />
        <span>Mundo</span>
      </button>
      <button type="button" className="view-btn" onClick={onHome} title="Centrar mapa en tu ubicación de casa (H)">
        <IconCrosshair />
        <span>Casa</span>
      </button>
    </div>
  );
}

interface PickBannerProps {
  pickingHome: boolean;
  onCancel: () => void;
}

/** "Click on the map to place your home" hint. */
export function PickBanner({ pickingHome, onCancel }: PickBannerProps) {
  if (!pickingHome) return null;
  return (
    <div className="pick-banner">
      <span>Haz clic en el mapa para fijar tu ubicación · Esc cancelar</span>
      <button type="button" className="pick-cancel-btn" onClick={onCancel}>
        Cancelar
      </button>
    </div>
  );
}

interface MapNotesProps {
  mapReady: boolean;
  mapError: string | null;
}

/** Loading / failure note for the map itself. */
export function MapNotes({ mapReady, mapError }: MapNotesProps) {
  if (!mapReady && !mapError) return <div className="map-note">Cargando el mapa…</div>;
  if (mapError) {
    return (
      <div className="map-note map-note-error">
        No se pudo iniciar el mapa.
        <br />
        <small>{mapError}</small>
      </div>
    );
  }
  return null;
}

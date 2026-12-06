import {
  IconActivity,
  IconCpu,
  IconPlay,
  IconRadio,
  IconSearch,
  IconSliders,
  IconStop,
  IconVideo,
  IconVolumeOff,
  IconVolumeOn,
} from "@/components/icons";

interface Props {
  dotStateClass: string;
  stationsLabel: string;
  detectorLabel: string;
  records: number;
  linkOk: boolean;
  linkOnline: boolean;
  showFindButton: boolean;
  server: string;
  discovering: boolean;
  onDiscover: () => void;
  cinematicMode: boolean;
  isCinemaPaused: boolean;
  onToggleCinema: () => void;
  showStations: boolean;
  onToggleStations: () => void;
  isDrill: boolean;
  onToggleDrill: () => void;
  sound: boolean;
  onToggleSound: () => void;
  onOpenSettings: () => void;
}

/** Top bar: brand light, telemetry pills and the global toggles. */
export function TopBar({
  dotStateClass,
  stationsLabel,
  detectorLabel,
  records,
  linkOk,
  linkOnline,
  showFindButton,
  server,
  discovering,
  onDiscover,
  cinematicMode,
  isCinemaPaused,
  onToggleCinema,
  showStations,
  onToggleStations,
  isDrill,
  onToggleDrill,
  sound,
  onToggleSound,
  onOpenSettings,
}: Props) {
  return (
    <header className="topbar">
      <div className="brand">
        <span className={`brand-dot ${dotStateClass}`} />
        <span className="brand-name">
          VREM <b>EEW</b>
        </span>
      </div>

      <div className="stats">
        <span className="stat-pill">
          <IconRadio />
          <span>{stationsLabel}</span>
        </span>
        <span className="stat-pill is-secondary">
          <IconCpu />
          <span>{detectorLabel}</span>
        </span>
        <span className="stat-pill is-secondary">
          <IconActivity />
          <span>{records.toLocaleString()} rec</span>
        </span>

        <div
          className={`conn-pill ${linkOk ? "is-ok" : "is-bad"}`}
          title={linkOnline ? `Conectado a ${server}` : `Sin conexión con ${server}`}
        >
          <span>{linkOnline ? server : `Sin conexión · ${server}`}</span>
          {showFindButton && (
            <button
              type="button"
              className="conn-find-btn"
              onClick={onDiscover}
              disabled={discovering}
              title="Buscar proxy gqproxy en localhost o en la red local (UDP 8730)"
            >
              <IconSearch />
              {discovering ? "Buscando…" : "Buscar"}
            </button>
          )}
        </div>
      </div>

      <div className="topbar-actions">
        <button
          type="button"
          className={`ghost ${cinematicMode ? (isCinemaPaused ? "is-cinema-paused" : "is-active-toggle") : ""}`}
          onClick={onToggleCinema}
          title={
            isCinemaPaused
              ? "Cinemático en pausa por movimiento manual (clic para reanudar · C)"
              : "Modo cinemático: enfoca automáticamente zonas con actividad sísmica (C)"
          }
        >
          <IconVideo />
          <span>{isCinemaPaused ? "Pausa" : "Cinemático"}</span>
        </button>

        <button
          type="button"
          className={`ghost is-secondary-btn ${showStations ? "is-active-toggle" : ""}`}
          onClick={onToggleStations}
          title="Mostrar u ocultar las estaciones sísmicas de GlobalQuake"
        >
          <IconRadio />
          <span>Estaciones</span>
        </button>

        <button
          type="button"
          className={isDrill ? "btn-drill-stop" : "ghost"}
          onClick={onToggleDrill}
          title="Ensayo completo: sismo simulado, ondas P/S, colores por estado y cuenta hablada (T)"
        >
          {isDrill ? <IconStop /> : <IconPlay />}
          <span>{isDrill ? "Detener (T)" : "Simular (T)"}</span>
        </button>

        <button
          type="button"
          className={`ghost icon-btn ${!sound ? "is-muted" : ""}`}
          onClick={onToggleSound}
          title={sound ? "Silenciar audio hablado (S)" : "Activar audio hablado (S)"}
          aria-label={sound ? "Silenciar audio hablado" : "Activar audio hablado"}
        >
          {sound ? <IconVolumeOn /> : <IconVolumeOff />}
        </button>

        <button type="button" className="ghost" onClick={onOpenSettings}>
          <IconSliders />
          <span>Ajustes</span>
        </button>
      </div>
    </header>
  );
}

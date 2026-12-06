import type { Dispatch, FormEvent, SetStateAction } from "react";

import { IconClose, IconCrosshair, IconPlay, IconSearch } from "@/components/icons";
import type { SettingsDrafts } from "@/hooks/useSettingsStore";
import { formatAgeEs } from "@/lib/format";
import { HOME_PRESETS, THRESHOLD_PRESETS } from "@/lib/staticData";
import type { Settings } from "@/lib/status";

interface Props {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  drafts: SettingsDrafts;
  error: string | null;
  httpAgeSec: number | null;
  liveConnected: boolean;
  discoveryNote: string | null;
  discovering: boolean;
  onDiscover: () => void;
  onClose: () => void;
  onPickHome: () => void;
  onStartDrill: () => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}

/** Ajustes modal: proxy, home location, alert profile, audio and diagnostics. */
export function SettingsModal({
  settings,
  setSettings,
  drafts,
  error,
  httpAgeSec,
  liveConnected,
  discoveryNote,
  discovering,
  onDiscover,
  onClose,
  onPickHome,
  onStartDrill,
  onSubmit,
}: Props) {
  const {
    draftServer,
    draftLat,
    draftLon,
    draftMinMag,
    draftMaxKm,
    draftError,
    setDraftServer,
    setDraftLat,
    setDraftLon,
    setDraftMinMag,
    setDraftMaxKm,
  } = drafts;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={onSubmit}>
        <div className="modal-head">
          <h2>Ajustes</h2>
          <button type="button" className="ghost icon-btn" onClick={onClose} aria-label="Cerrar ajustes">
            <IconClose />
          </button>
        </div>

        <div className="field-group">
          <label htmlFor="proxy-server">Proxy gqproxy (host:puerto)</label>
          <div className="input-with-btn">
            <input
              id="proxy-server"
              type="text"
              value={draftServer}
              onChange={(e) => setDraftServer(e.target.value)}
              placeholder="192.168.100.40:8720"
            />
            <button type="button" className="ghost" onClick={onDiscover} disabled={discovering}>
              <IconSearch />
              <span>{discovering ? "Buscando…" : "Buscar en LAN"}</span>
            </button>
          </div>
          {discoveryNote && <div className="field-note">{discoveryNote}</div>}
        </div>

        <div className="field-group">
          <div className="field-label-row">
            <span>Ubicación de referencia (casa)</span>
            <button type="button" className="link-btn" onClick={onPickHome}>
              <IconCrosshair />
              <span>Elegir en el mapa</span>
            </button>
          </div>

          <div className="presets-row">
            {HOME_PRESETS.map((city) => (
              <button
                type="button"
                key={city.name}
                className="preset-chip"
                onClick={() => {
                  setDraftLat(String(city.lat));
                  setDraftLon(String(city.lon));
                }}
              >
                {city.name}
              </button>
            ))}
          </div>

          <div className="row">
            <label>
              Latitud
              <input type="number" step="0.0001" value={draftLat} onChange={(e) => setDraftLat(e.target.value)} />
            </label>
            <label>
              Longitud
              <input type="number" step="0.0001" value={draftLon} onChange={(e) => setDraftLon(e.target.value)} />
            </label>
          </div>
        </div>

        <div className="field-group">
          <div className="field-label-row">
            <span>Perfil de alertas</span>
            <button type="button" className="link-btn" onClick={onStartDrill}>
              <IconPlay />
              <span>Probar alerta</span>
            </button>
          </div>
          <div className="presets-row">
            {THRESHOLD_PRESETS.map((p) => (
              <button
                type="button"
                key={p.label}
                className={`preset-chip ${Math.abs(Number(draftMinMag) - p.minMag) < 0.05 ? "is-active" : ""}`}
                onClick={() => {
                  setDraftMinMag(String(p.minMag));
                }}
              >
                {p.label} ({p.desc})
              </button>
            ))}
          </div>
        </div>

        <div className="row">
          <label>
            Magnitud mínima
            <input type="number" step="0.1" value={draftMinMag} onChange={(e) => setDraftMinMag(e.target.value)} />
          </label>
          <label>
            Radio de alerta (km)
            <input type="number" step="10" value={draftMaxKm} onChange={(e) => setDraftMaxKm(e.target.value)} />
          </label>
        </div>

        <label>
          Vista inicial del mapa
          <select
            value={settings.defaultView}
            onChange={(e) => setSettings({ ...settings, defaultView: e.target.value === "home" ? "home" : "world" })}
          >
            <option value="world">Mapa mundial (actividad global + estaciones)</option>
            <option value="home">Casa (Venezuela)</option>
          </select>
        </label>

        <label>
          Volumen {Math.round(settings.volume * 100)}%
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.volume}
            onChange={(e) => setSettings({ ...settings, volume: Number(e.target.value) })}
          />
        </label>

        <label className="check">
          <input
            type="checkbox"
            checked={settings.cinematicMode}
            onChange={(e) => setSettings({ ...settings, cinematicMode: e.target.checked })}
          />
          Modo cinemático (enfocar zonas con actividad sísmica)
        </label>

        <label className="check">
          <input
            type="checkbox"
            checked={settings.showStations}
            onChange={(e) => setSettings({ ...settings, showStations: e.target.checked })}
          />
          Mostrar estaciones sísmicas GlobalQuake en el mapa
        </label>

        <label className="check">
          <input
            type="checkbox"
            checked={settings.sound}
            onChange={(e) => setSettings({ ...settings, sound: e.target.checked })}
          />
          Sonido / countdown hablado
        </label>

        <label className="check">
          <input
            type="checkbox"
            checked={settings.longCountdown}
            onChange={(e) => setSettings({ ...settings, longCountdown: e.target.checked })}
          />
          Modo largo (cuenta desde ETAs lejanos, con ticks)
        </label>

        <div className="diag-box">
          <div className="diag-title">Diagnóstico y zona ciega</div>
          <div className="diag-row">
            <span>
              Punto guardado: {settings.homeLat.toFixed(3)}, {settings.homeLon.toFixed(3)}
            </span>
            <span>
              Umbral: M {settings.minMag.toFixed(1)} · {settings.maxKm} km
            </span>
          </div>
          <div className="diag-row">
            <span>HTTP: {error ? `Sin conexión (${error})` : `En línea (${formatAgeEs(httpAgeSec ?? 0)})`}</span>
            <span>GQ Live: {liveConnected ? "Conectado" : "Desconectado"}</span>
          </div>
          <p className="diag-note">
            Dentro de ~70 km del epicentro, las ondas sísmicas pueden llegar antes o al mismo tiempo que la alerta (zona
            ciega). Datos comunitarios — la agencia oficial (FUNVISIS / USGS) prevalece.
          </p>
        </div>

        {draftError && <div className="form-error">{draftError}</div>}

        <div className="modal-actions">
          <button type="button" className="ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn-primary">
            Guardar
          </button>
        </div>
      </form>
    </div>
  );
}

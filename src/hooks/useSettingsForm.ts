import type { Dispatch, RefObject, SetStateAction } from "react";

import type { RegionMap } from "@/lib/regionMap";
import { normalizeServerInput, sanitizeSettings, type Settings } from "@/lib/status";
import type { SettingsDrafts } from "@/hooks/useSettingsStore";

interface Args {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  drafts: SettingsDrafts;
  setShowSettings: Dispatch<SetStateAction<boolean>>;
  setPickingHome: Dispatch<SetStateAction<boolean>>;
  mapRef: RefObject<RegionMap | null>;
}

export interface SettingsForm {
  openSettings: () => void;
  closeSettings: () => void;
  pickHomeOnMap: () => void;
  applyDraftSettings: (e?: { preventDefault: () => void }) => void;
}

/** Ajustes modal: draft seeding, validation and commit back into settings. */
export function useSettingsForm({
  settings,
  setSettings,
  drafts,
  setShowSettings,
  setPickingHome,
  mapRef,
}: Args): SettingsForm {
  const {
    draftServer,
    draftLat,
    draftLon,
    draftMinMag,
    draftMaxKm,
    setDraftServer,
    setDraftLat,
    setDraftLon,
    setDraftMinMag,
    setDraftMaxKm,
    setDraftError,
  } = drafts;

  const openSettings = () => {
    setDraftServer(settings.server);
    setDraftLat(String(settings.homeLat));
    setDraftLon(String(settings.homeLon));
    setDraftMinMag(String(settings.minMag));
    setDraftMaxKm(String(settings.maxKm));
    setDraftError(null);
    setShowSettings(true);
  };

  const closeSettings = () => setShowSettings(false);

  const pickHomeOnMap = () => {
    setShowSettings(false);
    setPickingHome(true);
  };

  const applyDraftSettings = (e?: { preventDefault: () => void }) => {
    if (e) e.preventDefault();
    const normServer = normalizeServerInput(draftServer);
    const lat = Number(draftLat);
    const lon = Number(draftLon);
    const minMag = Number(draftMinMag);
    const maxKm = Number(draftMaxKm);

    if (!normServer) {
      setDraftError("Ingresa la dirección IP o host del proxy (ej. 192.168.100.40:8720).");
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setDraftError("La latitud debe estar entre -90 y 90.");
      return;
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      setDraftError("La longitud debe estar entre -180 y 180.");
      return;
    }
    if (!Number.isFinite(minMag) || minMag < 0 || minMag > 9.5) {
      setDraftError("La magnitud mínima debe estar entre 0 y 9.5.");
      return;
    }
    if (!Number.isFinite(maxKm) || maxKm < 20 || maxKm > 10000) {
      setDraftError("El radio de alerta debe estar entre 20 y 10000 km.");
      return;
    }

    const next = sanitizeSettings({
      ...settings,
      server: normServer,
      homeLat: lat,
      homeLon: lon,
      minMag,
      maxKm,
    });
    setSettings(next);
    setDraftError(null);
    setShowSettings(false);
    mapRef.current?.recenterHome(next.homeLat, next.homeLon);
  };

  return { openSettings, closeSettings, pickHomeOnMap, applyDraftSettings };
}

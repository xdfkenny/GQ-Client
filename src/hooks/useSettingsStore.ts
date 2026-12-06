import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from "@/lib/status";

export interface SettingsDrafts {
  draftServer: string;
  draftLat: string;
  draftLon: string;
  draftMinMag: string;
  draftMaxKm: string;
  draftError: string | null;
  setDraftServer: Dispatch<SetStateAction<string>>;
  setDraftLat: Dispatch<SetStateAction<string>>;
  setDraftLon: Dispatch<SetStateAction<string>>;
  setDraftMinMag: Dispatch<SetStateAction<string>>;
  setDraftMaxKm: Dispatch<SetStateAction<string>>;
  setDraftError: Dispatch<SetStateAction<string | null>>;
}

export interface SettingsStore {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  loaded: boolean;
  drafts: SettingsDrafts;
}

/** Persisted settings plus the string-valued drafts used by the Ajustes form. */
export function useSettingsStore(): SettingsStore {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  // Draft inputs inside Ajustes so typing "-" or decimals never snaps to 0
  const [draftServer, setDraftServer] = useState(DEFAULT_SETTINGS.server);
  const [draftLat, setDraftLat] = useState(String(DEFAULT_SETTINGS.homeLat));
  const [draftLon, setDraftLon] = useState(String(DEFAULT_SETTINGS.homeLon));
  const [draftMinMag, setDraftMinMag] = useState(String(DEFAULT_SETTINGS.minMag));
  const [draftMaxKm, setDraftMaxKm] = useState(String(DEFAULT_SETTINGS.maxKm));
  const [draftError, setDraftError] = useState<string | null>(null);

  useEffect(() => {
    loadSettings()
      .then((s) => setSettings(s))
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (!loaded) return;
    saveSettings(settings).catch(() => undefined);
  }, [settings, loaded]);

  return {
    settings,
    setSettings,
    loaded,
    drafts: {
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
      setDraftError,
    },
  };
}

import { useEffect, type Dispatch, type RefObject, type SetStateAction } from "react";

import type { RegionMap } from "@/lib/regionMap";
import type { Settings } from "@/lib/status";

interface Args {
  showSettings: boolean;
  setShowSettings: Dispatch<SetStateAction<boolean>>;
  pickingHome: boolean;
  setPickingHome: Dispatch<SetStateAction<boolean>>;
  isDrill: boolean;
  stopDrill: () => void;
  toggleDrill: RefObject<() => void>;
  setSettings: Dispatch<SetStateAction<Settings>>;
  setShowLegend: Dispatch<SetStateAction<boolean>>;
  mapRef: RefObject<RegionMap | null>;
  homeLat: number;
  homeLon: number;
}

/** Global hotkeys: Esc closes/cancels, T/C/S/L/H/W drive the shell. */
export function useKeyboardShortcuts({
  showSettings,
  setShowSettings,
  pickingHome,
  setPickingHome,
  isDrill,
  stopDrill,
  toggleDrill,
  setSettings,
  setShowLegend,
  mapRef,
  homeLat,
  homeLon,
}: Args): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") {
        if (showSettings) setShowSettings(false);
        else if (pickingHome) setPickingHome(false);
        else if (isDrill) stopDrill();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const k = e.key.toLowerCase();
      if (k === "t") toggleDrill.current();
      else if (k === "c") setSettings((prev) => ({ ...prev, cinematicMode: !prev.cinematicMode }));
      else if (k === "s") setSettings((prev) => ({ ...prev, sound: !prev.sound }));
      else if (k === "l") setShowLegend((v) => !v);
      else if (k === "h") mapRef.current?.recenterHome(homeLat, homeLon);
      else if (k === "w") mapRef.current?.setViewWorld();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    showSettings,
    pickingHome,
    isDrill,
    stopDrill,
    toggleDrill,
    setShowSettings,
    setPickingHome,
    setSettings,
    setShowLegend,
    mapRef,
    homeLat,
    homeLon,
  ]);
}

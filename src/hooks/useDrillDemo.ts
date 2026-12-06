import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";

import type { CountdownResult } from "@/domain/countdown";
import { makeVenezuelaDoublet } from "@/lib/drill";
import type { CountdownPlayer } from "@/lib/spoken";
import type { Quake } from "@/lib/status";
import { DRILL_LINGER_SEC } from "@/lib/staticData";
import type { CinemaFocus } from "@/lib/uiTypes";

/** Per-quake bookkeeping for the spoken countdown. */
export interface SpokenState {
  quake: string;
  announced: boolean;
  arrived: boolean;
  lastSec: number;
}

interface Args {
  setDrill: Dispatch<SetStateAction<Quake | null>>;
  setDrillPartner: Dispatch<SetStateAction<Quake | null>>;
  isDrill: boolean;
  countdown: (CountdownResult & { at: number }) | null;
  homeLat: number;
  homeLon: number;
  playerRef: RefObject<CountdownPlayer | null>;
  spokenRef: RefObject<SpokenState>;
  lastCinemaFocusRef: RefObject<CinemaFocus | null>;
  setSpokenText: Dispatch<SetStateAction<string>>;
  setSpokenGloss: Dispatch<SetStateAction<string>>;
}

export interface DrillDemo {
  startDrill: () => void;
  stopDrill: () => void;
  toggleDrillRef: RefObject<() => void>;
}

/** Simulated earthquake ("Simular (T)"): synthetic quake 45 km from home. */
export function useDrillDemo({
  setDrill,
  setDrillPartner,
  isDrill,
  countdown,
  homeLat,
  homeLon,
  playerRef,
  spokenRef,
  lastCinemaFocusRef,
  setSpokenText,
  setSpokenGloss,
}: Args): DrillDemo {
  const startDrill = useCallback(() => {
    const spec = makeVenezuelaDoublet({ lat: homeLat, lon: homeLon });
    console.log(
      `vrem-drill: doublet M${spec.primary.magnitude} La Guaira + M${spec.partner.magnitude} San Felipe, primary ${spec.distanceKm.toFixed(0)} km / S ~${spec.sTravelSec.toFixed(0)} s`,
    );
    (window as unknown as { __vremDrill?: string }).__vremDrill = "running";
    playerRef.current?.stopAll();
    playerRef.current!.init().catch(() => undefined);
    lastCinemaFocusRef.current = null;
    spokenRef.current = { quake: "", announced: false, arrived: false, lastSec: -1 };
    setSpokenText("");
    setSpokenGloss("");
    setDrill(spec.primary);
    setDrillPartner(spec.partner);
  }, [
    homeLat,
    homeLon,
    playerRef,
    spokenRef,
    lastCinemaFocusRef,
    setSpokenText,
    setSpokenGloss,
    setDrill,
    setDrillPartner,
  ]);

  const stopDrill = useCallback(() => {
    playerRef.current?.stopAll();
    (window as unknown as { __vremDrill?: string }).__vremDrill = "stopped";
    setDrill(null);
    setDrillPartner(null);
    setSpokenText("");
    setSpokenGloss("");
    spokenRef.current = { quake: "", announced: false, arrived: false, lastSec: -1 };
  }, [playerRef, spokenRef, setDrill, setDrillPartner, setSpokenText, setSpokenGloss]);

  useEffect(() => {
    if (isDrill && countdown && countdown.sSec < -DRILL_LINGER_SEC) {
      console.log("vrem-drill: done");
      (window as unknown as { __vremDrill?: string }).__vremDrill = "done";
      playerRef.current?.stopAll();
      setDrill(null);
      setDrillPartner(null);
      setSpokenText("");
      setSpokenGloss("");
      spokenRef.current = { quake: "", announced: false, arrived: false, lastSec: -1 };
    }
  }, [isDrill, countdown, playerRef, spokenRef, setDrill, setDrillPartner, setSpokenText, setSpokenGloss]);

  const toggleDrillRef = useRef<() => void>(() => {});
  // Updated after render instead of during it (refs must not be written while
  // rendering); the callback stays fresh for the keyboard shortcuts.
  useEffect(() => {
    toggleDrillRef.current = () => {
      if (isDrill) stopDrill();
      else startDrill();
    };
  }, [isDrill, stopDrill, startDrill]);

  return { startDrill, stopDrill, toggleDrillRef };
}

import { useEffect, type RefObject } from "react";

import { longParts, partsOf, type CountdownPlayer } from "@/lib/spoken";
import type { HomeThreat } from "@/hooks/useHomeThreat";
import type { Settings } from "@/lib/status";
import type { SpokenState } from "@/hooks/useDrillDemo";

interface Args {
  threat: HomeThreat;
  settings: Settings;
  playerRef: RefObject<CountdownPlayer | null>;
  spokenRef: RefObject<SpokenState>;
}

/** Speaks the countdown for the home EEW / drill, with tick pacing. */
export function useSpokenCountdown({ threat, settings, playerRef, spokenRef }: Args): void {
  const { homeEewGate, homeQuake, countdown } = threat;

  useEffect(() => {
    const p = playerRef.current!;
    p.setAudioParams(settings.volume, settings.sound);
    if (!homeEewGate || !homeQuake || !countdown) {
      p.stopAll();
      spokenRef.current.lastSec = -1;
      return;
    }
    const uid = String(homeQuake.uuid ?? `${homeQuake.origin}`);
    if (spokenRef.current.quake !== uid) {
      spokenRef.current = { quake: uid, announced: false, arrived: false, lastSec: -1 };
    }

    if (countdown.sSec <= 0) {
      if (!spokenRef.current.arrived && countdown.sSec > -3) {
        const first = !spokenRef.current.announced;
        spokenRef.current.arrived = true;
        spokenRef.current.announced = true;
        spokenRef.current.lastSec = 0;
        p.play(first ? ["alert", "arrive"] : ["arrive"]);
      }
      return;
    }

    const sec = Math.ceil(countdown.sSec);
    if (sec === spokenRef.current.lastSec) return;
    spokenRef.current.lastSec = sec;

    const dueMs = homeQuake.origin + (countdown.sTravel - sec) * 1000;
    const first = !spokenRef.current.announced;
    if (first) {
      const phrase = sec > 10 ? longParts(sec, true) : partsOf(sec);
      spokenRef.current.announced = true;
      p.play(["alert", ...phrase]);
    } else if (!settings.longCountdown && sec > 10) {
      return;
    } else if (sec > 10) {
      p.play(sec % 10 === 0 ? partsOf(sec) : ["ding"], dueMs);
    } else {
      p.play(partsOf(sec), dueMs);
    }
  }, [
    homeEewGate,
    homeQuake,
    countdown,
    settings.volume,
    settings.sound,
    settings.longCountdown,
    playerRef,
    spokenRef,
  ]);
}

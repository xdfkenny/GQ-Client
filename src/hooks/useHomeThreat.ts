import { useMemo } from "react";

import { computeCountdown, type CountdownResult } from "@/domain/countdown";
import { gcdKm } from "@/lib/geo";
import type { Quake, Settings } from "@/lib/status";

interface Args {
  drill: Quake | null;
  liveQuakes: Quake[];
  isDrill: boolean;
  settings: Settings;
  /** Animation tick: keeps the ETA of an in-flight quake moving. */
  clock: number;
}

export interface HomeThreat {
  homeQuake: Quake | null;
  countdown: (CountdownResult & { at: number }) | null;
  homeEewGate: boolean;
}

/** Picks the quake that threatens the home point right now, plus its ETA. */
export function useHomeThreat({ drill, liveQuakes, isDrill, settings, clock }: Args): HomeThreat {
  const homeQuake = useMemo(() => {
    if (drill) return drill;
    // `clock` is the timestamp of the last animation tick — pure to read
    // during render, unlike `Date.now()`.
    const now = clock;
    let best: Quake | null = null;
    let bestUrgency = Number.POSITIVE_INFINITY;
    for (const q of liveQuakes) {
      if (q.magnitude < settings.minMag) continue;
      const dist = gcdKm(settings.homeLat, settings.homeLon, q.lat, q.lon);
      if (dist > settings.maxKm) continue;
      const c = computeCountdown(
        { lat: q.lat, lon: q.lon, depth: q.depth, mag: q.magnitude },
        { lat: settings.homeLat, lon: settings.homeLon },
        (now - q.origin) / 1000,
      );
      // `valid` is the warning window: the distance is inside the travel-time
      // table, the S wave is at most 180 s away, and the event lingers at most
      // 30 s after arrival. Without it the gate would keep an event selected
      // indefinitely (the old code only checked the 25 s linger) and, past the
      // table's 2000 km, would announce a fabricated S-wave ETA.
      if (!c.valid) continue;
      // Soonest S arrival wins; once a wave has arrived, the most recent
      // arrival (closest to zero) wins, so the card follows what is shaking
      // home right now instead of the first entry in feed order.
      const urgency = c.sSec > 0 ? c.sSec : 1_000_000 - c.sSec;
      if (urgency < bestUrgency) {
        bestUrgency = urgency;
        best = q;
      }
    }
    return best;
  }, [drill, liveQuakes, settings.minMag, settings.maxKm, settings.homeLat, settings.homeLon, clock]);

  const countdown = useMemo(() => {
    if (!homeQuake) return null;
    const at = clock;
    const result = computeCountdown(
      {
        lat: homeQuake.lat,
        lon: homeQuake.lon,
        depth: homeQuake.depth,
        mag: homeQuake.magnitude,
      },
      { lat: settings.homeLat, lon: settings.homeLon },
      (at - homeQuake.origin) / 1000,
    );
    return { ...result, at };
  }, [homeQuake, settings.homeLat, settings.homeLon, clock]);

  const homeEewGate = !!homeQuake && !!countdown && (isDrill || countdown.valid);

  return { homeQuake, countdown, homeEewGate };
}

import { useEffect, useRef, useState } from "react";

import type { CountdownResult } from "@/domain/countdown";
import type { Quake } from "@/lib/status";

interface Args {
  homeQuake: Quake | null;
  countdown: (CountdownResult & { at: number }) | null;
}

/** Remembers the last announced ETA so revisions that push the S wave later
 *  surface a "recalculando" hint on the card. */
export function useEtaRecalc({ homeQuake, countdown }: Args): number {
  const [etaRecalcUntil, setEtaRecalcUntil] = useState(0);
  const prevEtaRef = useRef<{ uid: string; sSec: number } | null>(null);

  useEffect(() => {
    if (!homeQuake || !countdown) {
      prevEtaRef.current = null;
      return;
    }
    const uid = String(homeQuake.uuid ?? homeQuake.origin);
    const prev = prevEtaRef.current;
    if (prev && prev.uid === uid && countdown.sSec - prev.sSec >= 2) {
      setEtaRecalcUntil(Date.now() + 2500);
    }
    prevEtaRef.current = { uid, sSec: countdown.sSec };
  }, [homeQuake, countdown]);

  return etaRecalcUntil;
}

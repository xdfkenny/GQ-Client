import { useMemo } from "react";

import { upsertLiveQuake } from "@/lib/quakeStore";
import type { LiveFeed, Quake, Status } from "@/lib/status";

interface Args {
  drill: Quake | null;
  drillPartner: Quake | null;
  liveFeed: LiveFeed | null;
  status: Status | null;
}

export interface LiveQuakes {
  liveQuakes: Quake[];
  isDrill: boolean;
}

/** Drill entry first, then the GlobalQuake stream merged with the HTTP feed. */
export function useLiveQuakes({ drill, drillPartner, liveFeed, status }: Args): LiveQuakes {
  const liveQuakes = useMemo<Quake[]>(() => {
    const out: Quake[] = [];
    if (drill) out.push(drill);
    if (drillPartner && drillPartner !== drill) out.push(drillPartner);
    for (const q of liveFeed?.quakes ?? []) {
      if (Number.isFinite(q.magnitude)) {
        upsertLiveQuake(out, q, drill, true);
      }
    }
    for (const q of status?.earthquakes ?? []) {
      if (Number.isFinite(q.magnitude)) {
        upsertLiveQuake(out, q, drill, true);
      }
    }
    return out;
  }, [drill, drillPartner, status?.earthquakes, liveFeed?.quakes]);

  const isDrill = !!drill && liveQuakes[0] === drill;

  return { liveQuakes, isDrill };
}

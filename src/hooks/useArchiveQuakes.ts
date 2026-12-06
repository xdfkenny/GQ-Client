import { useMemo } from "react";

import { gcdKm } from "@/lib/geo";
import { dayGroupLabel } from "@/lib/format";
import { quakeId } from "@/lib/quakeStore";
import type { Quake } from "@/lib/status";

export type SidebarRow =
  | { type: "day"; label: string }
  | { type: "quake"; quake: Quake; id: string };

interface Args {
  archived: Quake[] | undefined;
  homeLat: number;
  homeLon: number;
  maxKm: number;
  minMagFilter: number;
  scope: "local" | "all";
  nowMs: number;
}

export interface ArchiveQuakes {
  archivedValid: Quake[];
  archivedFiltered: Quake[];
  archivedLocal: Quake[];
  archivedAll: Quake[];
  archived: Quake[];
  archivedRows: SidebarRow[];
}

/** Sidebar archive pipeline: validity → magnitude filter → radius/top-N → day headers. */
export function useArchiveQuakes({
  archived,
  homeLat,
  homeLon,
  maxKm,
  minMagFilter,
  scope,
  nowMs,
}: Args): ArchiveQuakes {
  const archivedValid = useMemo(() => (archived ?? []).filter((q) => Number.isFinite(q.magnitude)), [archived]);

  const archivedFiltered = useMemo(
    () => (minMagFilter > 0 ? archivedValid.filter((q) => q.magnitude >= minMagFilter) : archivedValid),
    [archivedValid, minMagFilter],
  );

  const archivedLocal = useMemo(
    () =>
      archivedFiltered.filter((q) => gcdKm(homeLat, homeLon, q.lat, q.lon) <= maxKm).slice(0, 60),
    [archivedFiltered, homeLat, homeLon, maxKm],
  );

  const archivedAll = useMemo(() => archivedFiltered.slice(0, 50), [archivedFiltered]);

  const visible = scope === "local" ? archivedLocal : archivedAll;

  const archivedRows = useMemo(() => {
    const out: SidebarRow[] = [];
    let lastDay = "";
    visible.forEach((q, i) => {
      const day = dayGroupLabel(q.origin, nowMs);
      if (day !== lastDay) {
        out.push({ type: "day", label: day });
        lastDay = day;
      }
      out.push({ type: "quake", quake: q, id: quakeId(q, i) });
    });
    return out;
  }, [visible, nowMs]);

  return {
    archivedValid,
    archivedFiltered,
    archivedLocal,
    archivedAll,
    archived: visible,
    archivedRows,
  };
}

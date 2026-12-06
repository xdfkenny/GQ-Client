import { gcdKm } from "@/lib/geo";
import type { Quake } from "@/lib/status";

/** Strongest first; newest first on a magnitude tie. Used by the card and camera. */
export function sortLiveQuakes(list: Quake[]): Quake[] {
  return [...list].sort((a, b) => b.magnitude - a.magnitude || b.origin - a.origin);
}

/** Stable list key for a quake: prefers the server uuid. */
export function quakeId(q: Quake, fallbackIndex: number): string {
  return String(q.uuid ?? `q-${fallbackIndex}-${q.origin}`);
}

/** Index of an entry that already represents `candidate`, or -1. */
export function findDuplicateQuakeIndex(list: Quake[], candidate: Quake): number {
  for (let i = 0; i < list.length; i++) {
    const q = list[i];
    if (q.uuid && candidate.uuid) {
      // A UUID is the event identity. Two different UUIDs 30 km and 5 s apart
      // are a real doublet (e.g. Venezuela 2025), not two copies of one event.
      if (q.uuid === candidate.uuid) return i;
      continue;
    }
    // Fallback only for entries without a UUID (e.g. some HTTP/USGS feeds).
    if (
      Math.abs(q.origin - candidate.origin) < 120_000 &&
      gcdKm(q.lat, q.lon, candidate.lat, candidate.lon) < 350
    ) {
      return i;
    }
  }
  return -1;
}

/** Whether `candidate` is a newer revision of `existing`. */
export function shouldReplaceQuake(existing: Quake, candidate: Quake): boolean {
  const eRev =
    typeof existing.revision === "number" && Number.isFinite(existing.revision) ? existing.revision : null;
  const cRev =
    typeof candidate.revision === "number" && Number.isFinite(candidate.revision) ? candidate.revision : null;
  if (eRev !== null && cRev !== null && cRev !== eRev) {
    return cRev > eRev;
  }
  const eUpd =
    typeof existing.last_update === "number" && Number.isFinite(existing.last_update)
      ? existing.last_update
      : null;
  const cUpd =
    typeof candidate.last_update === "number" && Number.isFinite(candidate.last_update)
      ? candidate.last_update
      : null;
  if (eUpd !== null && cUpd !== null && cUpd !== eUpd) {
    return cUpd > eUpd;
  }
  if (candidate.source === "native" && existing.source !== "native") return true;
  if (existing.source === "native" && candidate.source !== "native") return false;
  return (
    candidate.lat !== existing.lat ||
    candidate.lon !== existing.lon ||
    candidate.depth !== existing.depth ||
    candidate.origin !== existing.origin ||
    candidate.magnitude !== existing.magnitude
  );
}

/** Insert or upgrade `candidate` in `list`, protecting the drill entry. */
export function upsertLiveQuake(
  list: Quake[],
  candidate: Quake,
  protectedFirst: Quake | null,
  allowReplace: boolean,
): void {
  const idx = findDuplicateQuakeIndex(list, candidate);
  if (idx < 0) {
    list.push(candidate);
    return;
  }
  if (!allowReplace) return;
  const existing = list[idx];
  if (protectedFirst && existing === protectedFirst) return;
  if (shouldReplaceQuake(existing, candidate)) {
    list[idx] = {
      ...candidate,
      region: candidate.region || existing.region,
      source: candidate.source || existing.source,
    };
  }
}

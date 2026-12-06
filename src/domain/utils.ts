/** Small shared helpers (ported minimally from the TREM core). */

/** JMA shindo float -> integer bucket (0-9). */
export function intensityFloatToInt(shindo: number): number {
  if (!Number.isFinite(shindo) || shindo <= 0) return 0;
  return Math.min(9, Math.round(shindo));
}

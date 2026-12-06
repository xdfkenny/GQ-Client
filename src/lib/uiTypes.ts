/** Visual severity tiers of the top-left alert card. */
export type CardTier = "drill" | "strong" | "warning" | "advisory" | "detected" | "cluster";

/** Last camera target chosen by the cinematic director (debounce state). */
export interface CinemaFocus {
  key: string;
  at: number;
  radiusKm: number;
  lat: number;
  lon: number;
}

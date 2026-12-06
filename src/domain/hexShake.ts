/**
 * Local hexagon shakemap for small earthquakes.
 *
 * A < M3.5 event has a felt footprint only a few km across. Colouring a whole
 * admin region for that is misleading, so small events get GlobalQuake-style
 * hexagons: each cell is coloured by the estimated MMI at its centre, and only
 * cells that are actually felt are drawn.
 */
import { mmiStyle } from "@/domain/mmi";
import { estimateShaking } from "@/domain/shaking";
import { destination } from "@/lib/geo";
import type { Quake } from "@/lib/status";

/** Strictly below this magnitude the hexagon shakemap is used. */
export const SMALL_QUAKE_MAG = 3.5;

export interface HexCell {
  mmi: number;
  color: string;
  /** Closed [lon, lat] ring. */
  ring: number[][];
}

const MIN_MMI = 2;
const MAX_CELLS = 600;
const KM_PER_DEG = 111.32;

function feltRadiusKm(eq: Quake, depthKm: number): number {
  const epicenter = { lat: eq.lat, lon: eq.lon };
  let last = 0;
  for (let r = 1; r <= 120; r += 1) {
    const point = destination(eq.lat, eq.lon, 0, r);
    if (estimateShaking(epicenter, point, depthKm, eq.magnitude).mmi >= MIN_MMI) {
      last = r;
    } else if (last > 0 && r > last + 10) {
      break;
    }
  }
  return last;
}

function hexRing(lat: number, lon: number, sizeKm: number, cosLat: number): number[][] {
  const ring: number[][] = [];
  for (let k = 0; k <= 6; k++) {
    const angle = (Math.PI / 3) * k;
    const dx = sizeKm * Math.cos(angle);
    const dy = sizeKm * Math.sin(angle);
    ring.push([lon + dx / (KM_PER_DEG * cosLat), lat + dy / KM_PER_DEG]);
  }
  return ring;
}

/** Hex cells of the felt area, or [] when the event is not felt / not small. */
export function quakeHexShakemap(eq: Quake): HexCell[] {
  if (!(eq.magnitude < SMALL_QUAKE_MAG)) return [];
  if (!Number.isFinite(eq.lat) || !Number.isFinite(eq.lon) || !(eq.magnitude > 0)) return [];

  const depthKm = Math.max(Number.isFinite(eq.depth) ? eq.depth : 10, 1);
  const felt = feltRadiusKm(eq, depthKm);
  if (felt <= 0) return [];

  const epicenter = { lat: eq.lat, lon: eq.lon };
  const cosLat = Math.max(0.2, Math.cos((eq.lat * Math.PI) / 180));
  let sizeKm = Math.min(5, Math.max(1.2, felt / 3));

  for (let attempt = 0; attempt < 3; attempt++) {
    const cells: HexCell[] = [];
    // Flat-top hex tiling: columns spaced 1.5 * size, rows sqrt(3) * size,
    // and every odd column shifted vertically by half a row. Offsetting rows
    // horizontally instead leaves diamond-shaped gaps.
    const dx = 1.5 * sizeKm;
    const dy = Math.sqrt(3) * sizeKm;
    const radius = felt + sizeKm * 2;
    const nx = Math.ceil(radius / dx) + 1;
    const ny = Math.ceil(radius / dy) + 1;
    let overflow = false;

    for (let col = -nx; col <= nx && !overflow; col++) {
      const cx = col * dx;
      const offset = (col & 1) !== 0 ? dy / 2 : 0;
      for (let row = -ny; row <= ny; row++) {
        const cy = row * dy + offset;
        if (Math.hypot(cx, cy) > radius) continue;
        const lat = eq.lat + cy / KM_PER_DEG;
        const lon = eq.lon + cx / (KM_PER_DEG * cosLat);
        const shaking = estimateShaking(epicenter, { lat, lon }, depthKm, eq.magnitude);
        if (shaking.mmi < MIN_MMI) continue;
        cells.push({
          mmi: shaking.mmi,
          color: mmiStyle(shaking.mmi).bg,
          ring: hexRing(lat, lon, sizeKm, cosLat),
        });
        if (cells.length > MAX_CELLS) {
          overflow = true;
          break;
        }
      }
    }
    if (!overflow) return cells;
    sizeKm *= 1.5;
  }
  return [];
}

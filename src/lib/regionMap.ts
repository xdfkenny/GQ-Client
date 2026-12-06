/**
 * The map of the client: MapLibre GL drawing ONLY our own vector data plus
 * live GlobalQuake station markers, detection clusters, TREM choropleth, and
 * simultaneous worldwide P/S wavefront rings.
 *
 *   regions.pmtiles  layer "a"  states / provinces  (id, iso, name)
 *                    layer "c"  country outline   (iso)
 */
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { FeatureCollection } from "geojson";
import "maplibre-gl/dist/maplibre-gl.css";
import { PMTiles, Protocol } from "pmtiles";

import { circlePolygon, wrapLon } from "./geo";
import type { Cluster, StationTuple } from "./status";

maplibregl.setWorkerUrl(workerUrl);

const SEA = "#0C0E13";
const LAND = "#151821";
const STATE_LINE = "#252A36";
const COUNTRY_LINE = "#3F4B5E";
const ARCHIVE_KEY = "regions";
const WORLD_VIEW = { center: [-66.885, 14] as [number, number], zoom: 2.0 };
const HOME_ZOOM = 5.4;
type MMap = maplibregl.Map;
const MAX_TILE_ZOOM = 9;

export const MAP_ATTRIBUTION =
  "Límites: <a href='https://www.geoboundaries.org/' target='_blank' rel='noreferrer'>geoBoundaries</a> " +
  "(CC BY 4.0, CC BY 3.0 IGO, ODbL o dominio público según el país)";

export interface RegionStyle {
  color: string;
  alpha: number;
}

export interface HoverRegion {
  name: string;
  iso: string;
  intensity?: string;
  lngLat?: { lat: number; lon: number };
}

export interface StationHover {
  code: string;
  ratio: number;
  eventMode: boolean;
  hasData: boolean;
}

export interface MapQuake {
  id: string;
  lat: number;
  lon: number;
  magnitude: number;
  title: string;
  detail: string;
  subdetail?: string;
  active?: boolean;
  drill?: boolean;
  selected?: boolean;
}

export interface WaveRingSpec {
  lat: number;
  lon: number;
  wave: "P" | "S";
  radiusKm: number;
  alpha: number;
}

const protocol = new Protocol();
let protocolRegistered = false;
if (!protocolRegistered) {
  try {
    maplibregl.addProtocol("pmtiles", protocol.tile);
    protocolRegistered = true;
  } catch {
    protocolRegistered = true;
  }
}

let archivePromise: Promise<PMTiles> | null = null;
function loadRegionsArchive(): Promise<PMTiles> {
  if (!archivePromise) {
    archivePromise = (async () => {
      const res = await fetch("/geo/regions.pmtiles");
      if (!res.ok) throw new Error(`regions.pmtiles: HTTP ${res.status}`);
      const data = await res.arrayBuffer();
      const archive = new PMTiles({
        getKey: () => ARCHIVE_KEY,
        getBytes: async (offset, length) => ({ data: data.slice(offset, offset + length) }),
      });
      protocol.add(archive);
      return archive;
    })().catch((err) => {
      archivePromise = null;
      throw err;
    });
  }
  return archivePromise;
}

function stationLevel(ratio: number, flags: number): number {
  const eventMode = (flags & 1) !== 0;
  const hasData = (flags & 2) !== 0;
  if (!hasData && !eventMode) return 0;
  if (ratio >= 10000) return 5;
  if (ratio >= 1000) return 4;
  if (ratio >= 64 || (eventMode && ratio >= 24)) return 3;
  if (ratio >= 12 || eventMode) return 2;
  return hasData ? 1 : 0;
}

const TRIANGLE_SPECS: ReadonlyArray<{ id: string; fill: string; stroke: string; strokeWidth: number }> = [
  { id: "tri-0", fill: "#334155", stroke: "#090d13", strokeWidth: 1.8 },
  { id: "tri-1", fill: "#22c55e", stroke: "#090d13", strokeWidth: 2.0 },
  { id: "tri-2", fill: "#facc15", stroke: "#090d13", strokeWidth: 2.2 },
  { id: "tri-3", fill: "#f97316", stroke: "#ffffff", strokeWidth: 2.4 },
  { id: "tri-4", fill: "#ef4444", stroke: "#ffffff", strokeWidth: 2.6 },
  { id: "tri-5", fill: "#e879f9", stroke: "#ffffff", strokeWidth: 2.8 },
];

function createTriangleImageData(
  fill: string,
  stroke: string,
  strokeWidth: number,
): { width: number; height: number; data: Uint8Array } {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return { width: size, height: size, data: new Uint8Array(size * size * 4) };
  }
  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.moveTo(16, 3.5);
  ctx.lineTo(26.8, 22.3);
  ctx.lineTo(5.2, 22.3);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = stroke;
  ctx.stroke();
  const img = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(img.data.buffer) };
}

function registerStationTriangles(map: MMap): void {
  for (const spec of TRIANGLE_SPECS) {
    if (!map.hasImage(spec.id)) {
      map.addImage(
        spec.id,
        createTriangleImageData(spec.fill, spec.stroke, spec.strokeWidth),
        { pixelRatio: 2 },
      );
    }
  }
}

function quakeSignature(q: MapQuake): string {
  return `${q.lat.toFixed(4)}|${q.lon.toFixed(4)}|${q.magnitude.toFixed(2)}|${!!q.active}|${!!q.drill}|${!!q.selected}|${q.title}|${q.detail}|${q.subdetail ?? ""}`;
}

function applyQuakeElement(el: HTMLElement, q: MapQuake): void {
  const stroke = q.drill ? "#7C3AED" : "#E5484D";
  el.className =
    "quake-dot" +
    (q.active ? " quake-dot-active" : "") +
    (q.drill ? " quake-dot-drill" : "") +
    (q.selected ? " quake-dot-selected" : "");
  el.textContent = "";

  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("width", "26");
  svg.setAttribute("height", "26");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("epicenter-x");

  const outer1 = document.createElementNS(svgNs, "line");
  outer1.setAttribute("x1", "5");
  outer1.setAttribute("y1", "5");
  outer1.setAttribute("x2", "19");
  outer1.setAttribute("y2", "19");
  outer1.setAttribute("stroke", "#FFFFFF");
  outer1.setAttribute("stroke-width", "5.5");
  outer1.setAttribute("stroke-linecap", "round");

  const outer2 = document.createElementNS(svgNs, "line");
  outer2.setAttribute("x1", "19");
  outer2.setAttribute("y1", "5");
  outer2.setAttribute("x2", "5");
  outer2.setAttribute("y2", "19");
  outer2.setAttribute("stroke", "#FFFFFF");
  outer2.setAttribute("stroke-width", "5.5");
  outer2.setAttribute("stroke-linecap", "round");

  const inner1 = document.createElementNS(svgNs, "line");
  inner1.setAttribute("x1", "5");
  inner1.setAttribute("y1", "5");
  inner1.setAttribute("x2", "19");
  inner1.setAttribute("y2", "19");
  inner1.setAttribute("stroke", stroke);
  inner1.setAttribute("stroke-width", "3");
  inner1.setAttribute("stroke-linecap", "round");

  const inner2 = document.createElementNS(svgNs, "line");
  inner2.setAttribute("x1", "19");
  inner2.setAttribute("y1", "5");
  inner2.setAttribute("x2", "5");
  inner2.setAttribute("y2", "19");
  inner2.setAttribute("stroke", stroke);
  inner2.setAttribute("stroke-width", "3");
  inner2.setAttribute("stroke-linecap", "round");

  svg.append(outer1, outer2, inner1, inner2);
  el.appendChild(svg);

  const label = document.createElement("span");
  label.className = "epicenter-mag-pill";
  label.textContent = `M ${q.magnitude.toFixed(1)}`;
  el.appendChild(label);
}

function buildPopupNode(q: MapQuake): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "map-popup";

  const titleEl = document.createElement("div");
  titleEl.className = "map-popup-title";
  titleEl.textContent = q.title;
  wrap.appendChild(titleEl);

  const detailEl = document.createElement("div");
  detailEl.className = "map-popup-detail";
  detailEl.textContent = q.detail;
  wrap.appendChild(detailEl);

  if (q.subdetail) {
    const subEl = document.createElement("div");
    subEl.className = "map-popup-sub";
    subEl.textContent = q.subdetail;
    wrap.appendChild(subEl);
  }
  return wrap;
}

export class RegionMap {
  private map: MMap;
  private quakeMarkers = new Map<string, maplibregl.Marker>();
  private quakeSigs = new Map<string, string>();
  private coloredIds = new Set<string>();
  private hoveredId: string | number | null = null;
  private pickMode = false;
  private homeMarker: maplibregl.Marker;
  onHover: ((info: HoverRegion | null) => void) | null = null;
  onStationHover: ((info: StationHover | null) => void) | null = null;
  onSelectQuake: ((id: string) => void) | null = null;
  onPickHome: ((lat: number, lon: number) => void) | null = null;
  onUserCameraMove: (() => void) | null = null;

  private constructor(map: MMap) {
    this.map = map;
    const el = document.createElement("div");
    el.className = "home-marker-wrap";
    const halo = document.createElement("span");
    halo.className = "home-halo";
    const dot = document.createElement("span");
    dot.className = "home-dot";
    const tag = document.createElement("span");
    tag.className = "home-tag";
    tag.textContent = "Tú";
    el.append(halo, dot, tag);
    // MapLibre owns the root element (position/transform/classes); our styling lives on the child.
    const root = document.createElement("div");
    root.appendChild(el);
    this.homeMarker = new maplibregl.Marker({ element: root, anchor: "center" }).setLngLat([0, 0]).addTo(map);
  }

  /** Load the tiles and start the map. Rejects when WebGL is unavailable. */
  static async create(container: HTMLElement, capitals: FeatureCollection): Promise<RegionMap> {
    await loadRegionsArchive();

    const style: maplibregl.StyleSpecification = {
      version: 8,
      sources: {
        regions: { type: "vector", url: `pmtiles://${ARCHIVE_KEY}`, promoteId: "id", maxzoom: MAX_TILE_ZOOM },
        capitals: { type: "geojson", data: capitals },
        ring: { type: "geojson", data: emptyCollection() },
        stations: { type: "geojson", data: emptyCollection() },
        clusters: { type: "geojson", data: emptyCollection() },
        waves: { type: "geojson", data: emptyCollection() },
      },
      layers: [
        { id: "sea", type: "background", paint: { "background-color": SEA } },
        {
          id: "land",
          type: "fill",
          source: "regions",
          "source-layer": "a",
          paint: {
            "fill-color": LAND,
            "fill-opacity": 1,
          },
        },
        {
          id: "choropleth",
          type: "fill",
          source: "regions",
          "source-layer": "a",
          paint: {
            "fill-color": ["coalesce", ["feature-state", "color"], "rgba(0,0,0,0)"],
            "fill-opacity": ["coalesce", ["feature-state", "alpha"], 0],
          },
        },
        {
          id: "states",
          type: "line",
          source: "regions",
          "source-layer": "a",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": STATE_LINE,
            "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.25, 5, 0.55, 9, 1.15],
          },
        },
        {
          id: "countries",
          type: "line",
          source: "regions",
          "source-layer": "c",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": COUNTRY_LINE,
            "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.65, 5, 1.15, 9, 1.9],
          },
        },
        {
          id: "state-hover",
          type: "line",
          source: "regions",
          "source-layer": "a",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": "#93c5fd",
            "line-width": 1.6,
            "line-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.8, 0],
          },
        },
        {
          id: "capitals",
          type: "circle",
          source: "capitals",
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 0.7, 7, 2.2],
            "circle-color": "#8fa1b5",
            "circle-opacity": 0.6,
          },
        },
        {
          id: "ring",
          type: "line",
          source: "ring",
          paint: { "line-color": "#2D7FF9", "line-width": 1.1, "line-opacity": 0.34 },
        },
        {
          id: "stations-layer",
          type: "symbol",
          source: "stations",
          layout: {
            "icon-image": ["concat", "tri-", ["to-string", ["get", "lvl"]]],
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            "icon-anchor": "center",
            "symbol-sort-key": ["get", "lvl"],
            "icon-size": [
              "interpolate",
              ["linear"],
              ["zoom"],
              1.5,
              ["match", ["get", "lvl"], 0, 0.44, 1, 0.58, 2, 0.78, 3, 0.94, 4, 1.1, 1.26],
              6.0,
              ["match", ["get", "lvl"], 0, 0.68, 1, 0.9, 2, 1.14, 3, 1.3, 4, 1.48, 1.68],
            ],
          },
          paint: {
            "icon-opacity": [
              "match",
              ["get", "lvl"],
              0, 0.48,
              1, 0.9,
              0.98,
            ],
          },
        },
        {
          id: "clusters-fill",
          type: "fill",
          source: "clusters",
          paint: {
            "fill-color": [
              "match",
              ["get", "level"],
              0, "#facc15",
              1, "#f59e0b",
              2, "#f97316",
              "#ef4444",
            ],
            "fill-opacity": 0.14,
          },
        },
        {
          id: "clusters-ring",
          type: "line",
          source: "clusters",
          paint: {
            "line-color": [
              "match",
              ["get", "level"],
              0, "#facc15",
              1, "#f59e0b",
              2, "#f97316",
              "#ef4444",
            ],
            "line-width": 2,
            "line-dasharray": [3, 2],
            "line-opacity": 0.9,
          },
        },
        {
          id: "wave-s-fill",
          type: "fill",
          source: "waves",
          filter: ["==", ["get", "wave"], "S"],
          paint: {
            "fill-color": "#E5484D",
            "fill-opacity": ["*", ["coalesce", ["get", "alpha"], 0], 0.09],
          },
        },
        {
          id: "wave-p",
          type: "line",
          source: "waves",
          filter: ["==", ["get", "wave"], "P"],
          layout: { "line-cap": "round" },
          paint: {
            "line-color": "#2D7FF9",
            "line-width": 2.0,
            "line-dasharray": [2, 2],
            "line-opacity": ["coalesce", ["get", "alpha"], 0],
          },
        },
        {
          id: "wave-s",
          type: "line",
          source: "waves",
          filter: ["==", ["get", "wave"], "S"],
          layout: { "line-cap": "round" },
          paint: {
            "line-color": "#E5484D",
            "line-width": 2.8,
            "line-dasharray": [3, 2],
            "line-opacity": ["coalesce", ["get", "alpha"], 0],
          },
        },
      ],
    };

    const map = new maplibregl.Map({
      container,
      style,
      center: WORLD_VIEW.center,
      zoom: WORLD_VIEW.zoom,
      minZoom: 1.1,
      maxZoom: 14,
      attributionControl: false,
    });
    map.addControl(
      new maplibregl.AttributionControl({ compact: true, customAttribution: MAP_ATTRIBUTION }),
      "bottom-right",
    );
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    const region = new RegionMap(map);

    map.on("style.load", () => {
      registerStationTriangles(map);
    });
    map.on("styleimagemissing", (e: maplibregl.MapStyleImageMissingEvent) => {
      if (e.id.startsWith("tri-")) {
        registerStationTriangles(map);
      }
    });

    map.on("movestart", (e: maplibregl.MapLibreEvent & { originalEvent?: Event }) => {
      if (e.originalEvent) {
        region.onUserCameraMove?.();
      }
    });

    map.on("mousemove", "stations-layer", (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = region.pickMode ? "crosshair" : "pointer";
      const p = f.properties as {
        code?: string;
        ratio?: number;
        eventMode?: boolean;
        hasData?: boolean;
      };
      region.onStationHover?.({
        code: String(p.code ?? ""),
        ratio: Number(p.ratio ?? 0),
        eventMode: Boolean(p.eventMode),
        hasData: Boolean(p.hasData),
      });
    });

    map.on("mouseleave", "stations-layer", () => {
      map.getCanvas().style.cursor = region.pickMode ? "crosshair" : "";
      region.onStationHover?.(null);
    });

    map.on("mousemove", "land", (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = region.pickMode ? "crosshair" : "pointer";
      const nextId = f.id ?? null;
      if (region.hoveredId !== nextId) {
        if (region.hoveredId !== null) {
          map.setFeatureState(
            { source: "regions", sourceLayer: "a", id: region.hoveredId },
            { hover: false },
          );
        }
        if (nextId !== null) {
          map.setFeatureState(
            { source: "regions", sourceLayer: "a", id: nextId },
            { hover: true },
          );
        }
        region.hoveredId = nextId;
      }
      const p = f.properties as { name?: string; iso?: string };
      const state =
        nextId !== null
          ? map.getFeatureState({ source: "regions", sourceLayer: "a", id: nextId })
          : null;
      region.onHover?.({
        name: p.name ?? "",
        iso: p.iso ?? "",
        intensity: state && typeof state.label === "string" ? state.label : undefined,
        lngLat: { lat: e.lngLat.lat, lon: e.lngLat.lng },
      });
    });

    map.on("mouseleave", "land", () => {
      map.getCanvas().style.cursor = region.pickMode ? "crosshair" : "";
      if (region.hoveredId !== null) {
        map.setFeatureState(
          { source: "regions", sourceLayer: "a", id: region.hoveredId },
          { hover: false },
        );
        region.hoveredId = null;
      }
      region.onHover?.(null);
    });

    map.on("click", (e: maplibregl.MapMouseEvent) => {
      if (!region.pickMode) return;
      region.onPickHome?.(
        Number(e.lngLat.lat.toFixed(5)),
        Number(wrapLon(e.lngLat.lng).toFixed(5)),
      );
    });

    await new Promise<void>((resolve, reject) => {
      map.once("load", () => {
        registerStationTriangles(map);
        resolve();
      });
      map.once("error", (e: maplibregl.ErrorEvent) => reject(new Error(e.error?.message ?? "map error")));
    });
    return region;
  }

  /** Enable or disable click-on-map home picking. */
  setPickMode(on: boolean): void {
    this.pickMode = on;
    this.map.getCanvas().style.cursor = on ? "crosshair" : "";
  }

  /** Home marker and alert radius ring; optionally centres to world or home view. */
  setHome(lat: number, lon: number, radiusKm: number, centreMode: "world" | "home" | "none"): void {
    this.homeMarker.setLngLat([lon, lat]);
    (this.map.getSource("ring") as maplibregl.GeoJSONSource | undefined)?.setData(circlePolygon(lat, lon, radiusKm));
    if (centreMode === "home") {
      this.map.jumpTo({ center: [lon, lat], zoom: HOME_ZOOM });
    } else if (centreMode === "world") {
      this.map.jumpTo({ center: WORLD_VIEW.center, zoom: WORLD_VIEW.zoom });
    }
  }

  /** Smoothly fly back to the configured home marker. */
  recenterHome(lat: number, lon: number): void {
    this.map.flyTo({ center: [lon, lat], zoom: HOME_ZOOM, duration: 1000 });
  }

  /** Smoothly fly out to the global seismic overview. */
  setViewWorld(): void {
    this.map.flyTo({ center: WORLD_VIEW.center, zoom: WORLD_VIEW.zoom, duration: 1200 });
  }

  /** Render live GlobalQuake colored station dots on the WebGL layer. */
  setStations(tuples: StationTuple[], visible: boolean): void {
    if (this.map.getLayer("stations-layer")) {
      this.map.setLayoutProperty("stations-layer", "visibility", visible ? "visible" : "none");
    }
    const src = this.map.getSource("stations") as maplibregl.GeoJSONSource | undefined;
    if (!src || !visible) return;

    const features: GeoJSON.Feature[] = new Array(tuples.length);
    for (let i = 0; i < tuples.length; i++) {
      const [lon, lat, ratio, flags, code] = tuples[i];
      features[i] = {
        type: "Feature",
        properties: {
          code,
          ratio,
          eventMode: (flags & 1) !== 0,
          hasData: (flags & 2) !== 0,
          lvl: stationLevel(ratio, flags),
        },
        geometry: { type: "Point", coordinates: [wrapLon(lon), lat] },
      };
    }
    src.setData({ type: "FeatureCollection", features });
  }

  /** Render active GlobalQuake detection clusters before hypocenter lock. */
  setClusters(clusters: Cluster[]): void {
    const src = this.map.getSource("clusters") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const features: GeoJSON.Feature[] = clusters.map((c) => ({
      type: "Feature",
      properties: { level: c.level },
      geometry: circlePolygon(c.lat, c.lon, 35 + c.level * 30, 64),
    }));
    src.setData({ type: "FeatureCollection", features });
  }

  /** Draw P and S wavefront rings for any number of simultaneous global earthquakes. */
  setMultiWaves(rings: WaveRingSpec[]): void {
    const src = this.map.getSource("waves") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const features: GeoJSON.Feature[] = rings.map((w) => ({
      type: "Feature",
      properties: { wave: w.wave, alpha: Math.max(0, Math.min(1, w.alpha)) },
      geometry: circlePolygon(w.lat, wrapLon(w.lon), w.radiusKm, 180),
    }));
    src.setData({ type: "FeatureCollection", features });
  }

  /** Replace or update quake markers; updates element & popup when state changes. */
  setQuakes(quakes: MapQuake[]): void {
    const wanted = new Set(quakes.map((q) => q.id));
    for (const [id, marker] of this.quakeMarkers) {
      if (!wanted.has(id)) {
        marker.remove();
        this.quakeMarkers.delete(id);
        this.quakeSigs.delete(id);
      }
    }
    for (const q of quakes) {
      const lngLat: [number, number] = [wrapLon(q.lon), q.lat];
      const sig = quakeSignature(q);
      const existing = this.quakeMarkers.get(q.id);
      if (existing) {
        existing.setLngLat(lngLat);
        if (this.quakeSigs.get(q.id) !== sig) {
          const inner = existing.getElement().firstElementChild as HTMLElement | null;
          if (inner) applyQuakeElement(inner, q);
          existing.getPopup()?.setDOMContent(buildPopupNode(q));
          this.quakeSigs.set(q.id, sig);
        }
        continue;
      }

      // MapLibre owns the root element; className rewrites only touch the inner child.
      const el = document.createElement("div");
      const inner = document.createElement("div");
      el.appendChild(inner);
      applyQuakeElement(inner, q);
      el.addEventListener("click", () => {
        this.onSelectQuake?.(q.id);
      });

      const popup = new maplibregl.Popup({ offset: 14, closeButton: false }).setDOMContent(
        buildPopupNode(q),
      );
      const marker = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat(lngLat)
        .setPopup(popup)
        .addTo(this.map);
      this.quakeMarkers.set(q.id, marker);
      this.quakeSigs.set(q.id, sig);
    }
  }

  /** Colour every region by how hard it shakes; null clears the colours. */
  setChoropleth(styles: Map<string, RegionStyle & { label?: string }> | null): void {
    for (const id of this.coloredIds) {
      this.map.setFeatureState(
        { source: "regions", sourceLayer: "a", id },
        { color: null, alpha: null, label: null },
      );
    }
    this.coloredIds.clear();
    if (!styles) return;
    for (const [id, style] of styles) {
      this.map.setFeatureState({ source: "regions", sourceLayer: "a", id }, { ...style });
      this.coloredIds.add(id);
    }
  }

  /** Move the camera so both home and the epicentre are in view. */
  focus(lat: number, lon: number, homeLat: number, homeLon: number): void {
    const b = new maplibregl.LngLatBounds()
      .extend([wrapLon(lon), lat])
      .extend([homeLon, homeLat]);
    this.map.fitBounds(b, { padding: 110, maxZoom: 6.4, duration: 1400 });
  }

  /** Cinematic camera focus on an active global quake or cluster zone. */
  focusAction(lat: number, lon: number, radiusKm: number): void {
    const zoom = radiusKm >= 600 ? 3.8 : radiusKm >= 300 ? 4.6 : radiusKm >= 120 ? 5.4 : 6.2;
    this.map.flyTo({
      center: [wrapLon(lon), lat],
      zoom,
      duration: 1300,
    });
  }

  /** Focus a single earthquake point and open its popup if present. */
  focusPoint(lat: number, lon: number, id?: string): void {
    this.map.flyTo({
      center: [wrapLon(lon), lat],
      zoom: Math.max(this.map.getZoom(), 5.8),
      duration: 900,
    });
    if (id) {
      const marker = this.quakeMarkers.get(id);
      const popup = marker?.getPopup();
      if (marker && popup && !popup.isOpen()) {
        marker.togglePopup();
      }
    }
  }

  destroy(): void {
    this.map.remove();
  }
}

function emptyCollection(): FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

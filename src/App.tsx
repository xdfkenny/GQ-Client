import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Feature, FeatureCollection } from "geojson";

import { computeCountdown } from "@/domain/countdown";
import { estimateShaking } from "@/domain/shaking";
import { intensityFloatToMmi, mmiDescription, mmiRoman, mmiStyle } from "@/domain/mmi";
import { CountdownPlayer, longParts, partsOf, phraseGlossEs, phraseText } from "@/lib/spoken";
import { radiusForTravel, shindoAlpha, shindoColor, visualWaveRadiusKm } from "@/lib/wavefront";
import {
  DEFAULT_SETTINGS,
  discoverProxy,
  fetchLiveFeed,
  fetchStatus,
  loadSettings,
  normalizeServerInput,
  sanitizeSettings,
  saveSettings,
  type LiveFeed,
  type Quake,
  type Settings,
  type StationTuple,
  type Status,
} from "@/lib/status";
import {
  RegionMap,
  type HoverRegion,
  type MapQuake,
  type RegionStyle,
  type StationHover,
  type WaveRingSpec,
} from "@/lib/regionMap";
import { gcdKm } from "@/lib/geo";
import { makeDrill } from "@/lib/drill";
import "./App.css";

interface RegionCenter {
  id: string;
  iso: string;
  name: string;
  lon: number;
  lat: number;
}

interface CityPreset {
  name: string;
  lat: number;
  lon: number;
}

const HOME_PRESETS: CityPreset[] = [
  { name: "Caracas", lat: 10.48304, lon: -66.88477 },
  { name: "Mérida", lat: 8.58972, lon: -71.15611 },
  { name: "Cumaná", lat: 10.45397, lon: -64.18256 },
  { name: "Valencia", lat: 10.16202, lon: -68.00765 },
  { name: "Maracaibo", lat: 10.6417, lon: -71.6125 },
  { name: "San Cristóbal", lat: 7.76694, lon: -72.225 },
];

const MMI_LEGEND = [
  { level: 1, label: "I" },
  { level: 2, label: "II" },
  { level: 3, label: "III" },
  { level: 4, label: "IV" },
  { level: 5, label: "V" },
  { level: 6, label: "VI" },
  { level: 7, label: "VII" },
  { level: 8, label: "VIII" },
  { level: 9, label: "IX" },
  { level: 10, label: "X+" },
].map((item) => ({ ...item, ...mmiStyle(item.level) }));

const STATION_LEGEND = [
  { label: "Normal", color: "#22c55e" },
  { label: "Elevado", color: "#facc15" },
  { label: "Evento", color: "#f97316" },
  { label: "Fuerte", color: "#ef4444" },
  { label: "Extremo", color: "#e879f9" },
];

const THRESHOLD_PRESETS = [
  { label: "Solo fuertes", minMag: 5.0, desc: "M 5.0+" },
  { label: "Equilibrado", minMag: 3.5, desc: "M 3.5+" },
  { label: "Todas", minMag: 2.0, desc: "M 2.0+" },
];

const DRILL_LINGER_SEC = 25;

// ------------------------------------------------------------------ SVG Icons
function IconRadio() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="2" />
      <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
    </svg>
  );
}

function IconCpu() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M15 9h0M2 15h4M18 9h4M18 15h4" />
    </svg>
  );
}

function IconActivity() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="22 12 18 12 15 20 9 4 6 12 2 12" />
    </svg>
  );
}

function IconVideo() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="23 7 16 12 23 17 23 7" />
      <rect x="1" y="5" width="15" height="14" rx="2" />
    </svg>
  );
}

function IconGlobe() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </svg>
  );
}

function IconPlay() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

function IconStop() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}

function IconVolumeOn() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  );
}

function IconVolumeOff() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <line x1="22" y1="9" x2="16" y2="15" />
      <line x1="16" y1="9" x2="22" y2="15" />
    </svg>
  );
}

function IconSliders() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="4" y1="21" x2="4" y2="14" />
      <line x1="4" y1="10" x2="4" y2="3" />
      <line x1="12" y1="21" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12" y2="3" />
      <line x1="20" y1="21" x2="20" y2="16" />
      <line x1="20" y1="12" x2="20" y2="3" />
      <line x1="1" y1="14" x2="7" y2="14" />
      <line x1="9" y1="8" x2="15" y2="8" />
      <line x1="17" y1="16" x2="23" y2="16" />
    </svg>
  );
}

function IconCrosshair() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="7" />
      <line x1="12" y1="2" x2="12" y2="5" />
      <line x1="12" y1="19" x2="12" y2="22" />
      <line x1="2" y1="12" x2="5" y2="12" />
      <line x1="19" y1="12" x2="22" y2="12" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    </svg>
  );
}

function IconSearch() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

function IconAlert() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function IconFlask() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h6" />
      <path d="M10 3v5.5l-5.2 8.7A2 2 0 0 0 6.5 20h11a2 2 0 0 0 1.7-2.8L14 8.5V3" />
      <path d="M7.5 14h9" />
    </svg>
  );
}

function IconClose() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

// ------------------------------------------------------------------ Helpers
async function loadCapitals(): Promise<FeatureCollection> {
  const csv = await (await fetch("/geo/capitals.csv")).text();
  const features: Feature[] = [];
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const c = line.split(",");
    const lat = Number(c[2]);
    const lon = Number(c[3]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      features.push({
        type: "Feature",
        properties: { name: c[1] },
        geometry: { type: "Point", coordinates: [lon, lat] },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

function formatQuakeTime(originMs: number): string {
  return new Date(originMs).toLocaleTimeString("es-VE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatClock24(ms: number): string {
  return new Date(ms).toLocaleTimeString("es-VE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function dayGroupLabel(originMs: number, nowMs: number): string {
  const d = new Date(originMs);
  const n = new Date(nowMs);
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(n) - startOfDay(d)) / 86_400_000);
  if (diffDays === 0) return "Hoy";
  if (diffDays === 1) return "Ayer";
  return d.toLocaleDateString("es-VE", { day: "2-digit", month: "2-digit" });
}

function formatAgeEs(ageSec: number): string {
  if (!Number.isFinite(ageSec) || ageSec < 2) return "ahora";
  if (ageSec < 60) return `hace ${Math.floor(ageSec)} s`;
  const min = Math.floor(ageSec / 60);
  if (min < 60) return `hace ${min} min`;
  return `hace ${Math.floor(min / 60)} h`;
}

function sourceMetaEs(src?: string): { tag: string; full: string; official: boolean } {
  const s = (src ?? "").toLowerCase();
  if (s === "usgs") return { tag: "USGS", full: "USGS · Oficial", official: true };
  if (s === "funvisis") return { tag: "FUNVISIS", full: "FUNVISIS · Oficial", official: true };
  if (s === "drill") return { tag: "Simulacro", full: "Simulacro local", official: false };
  if (s === "native") return { tag: "GQ en vivo", full: "Red GlobalQuake · No oficial", official: false };
  if (s === "rshake") return { tag: "RShake", full: "RaspberryShake · No oficial", official: false };
  if (s === "upstream") return { tag: "Comunidad", full: "Red comunitaria · No oficial", official: false };
  if (s === "local") return { tag: "Local", full: "Detector local gqproxy · No oficial", official: false };
  return { tag: src || "Proxy", full: `${src || "Proxy"} · No oficial`, official: false };
}

function quakeId(q: Quake, fallbackIndex: number): string {
  return String(q.uuid ?? `q-${fallbackIndex}-${q.origin}`);
}

function findDuplicateQuakeIndex(list: Quake[], candidate: Quake): number {
  for (let i = 0; i < list.length; i++) {
    const q = list[i];
    if (q.uuid && candidate.uuid && q.uuid === candidate.uuid) return i;
    if (
      Math.abs(q.origin - candidate.origin) < 120_000 &&
      gcdKm(q.lat, q.lon, candidate.lat, candidate.lon) < 350
    ) {
      return i;
    }
  }
  return -1;
}

function shouldReplaceQuake(existing: Quake, candidate: Quake): boolean {
  const eRev = typeof existing.revision === "number" && Number.isFinite(existing.revision) ? existing.revision : null;
  const cRev = typeof candidate.revision === "number" && Number.isFinite(candidate.revision) ? candidate.revision : null;
  if (eRev !== null && cRev !== null && cRev !== eRev) {
    return cRev > eRev;
  }
  const eUpd = typeof existing.last_update === "number" && Number.isFinite(existing.last_update) ? existing.last_update : null;
  const cUpd = typeof candidate.last_update === "number" && Number.isFinite(candidate.last_update) ? candidate.last_update : null;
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

function upsertLiveQuake(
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

// ------------------------------------------------------------------ App
export default function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [liveFeed, setLiveFeed] = useState<LiveFeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [pickingHome, setPickingHome] = useState(false);

  const [discovering, setDiscovering] = useState(false);
  const [discoveryNote, setDiscoveryNote] = useState<string | null>(null);

  // Draft inputs inside Ajustes so typing "-" or decimals never snaps to 0
  const [draftServer, setDraftServer] = useState(DEFAULT_SETTINGS.server);
  const [draftLat, setDraftLat] = useState(String(DEFAULT_SETTINGS.homeLat));
  const [draftLon, setDraftLon] = useState(String(DEFAULT_SETTINGS.homeLon));
  const [draftMinMag, setDraftMinMag] = useState(String(DEFAULT_SETTINGS.minMag));
  const [draftMaxKm, setDraftMaxKm] = useState(String(DEFAULT_SETTINGS.maxKm));
  const [draftError, setDraftError] = useState<string | null>(null);

  const [capitals, setCapitals] = useState<FeatureCollection | null>(null);
  const [regionCenters, setRegionCenters] = useState<RegionCenter[]>([]);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [hover, setHover] = useState<HoverRegion | null>(null);
  const [stationHover, setStationHover] = useState<StationHover | null>(null);
  const [selectedQuakeId, setSelectedQuakeId] = useState<string | null>(null);
  const [quakeScope, setQuakeScope] = useState<"local" | "all">("all");
  const [minMagFilter, setMinMagFilter] = useState<number>(0);
  const [showLegend, setShowLegend] = useState(true);
  const [liveCardIdx, setLiveCardIdx] = useState(0);

  const [drill, setDrill] = useState<Quake | null>(null);
  const [clock, setClock] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [lastStatusAt, setLastStatusAt] = useState<number | null>(null);
  const [lastFeedAt, setLastFeedAt] = useState<number | null>(null);
  const [etaRecalcUntil, setEtaRecalcUntil] = useState(0);
  const [spokenText, setSpokenText] = useState("");
  const [spokenGloss, setSpokenGloss] = useState("");

  // Cinematic mode state
  const [cinemaPausedUntil, setCinemaPausedUntil] = useState(0);
  const [cinemaCycleTick, setCinemaCycleTick] = useState(0);
  const [cinemaTargetLabel, setCinemaTargetLabel] = useState<string | null>(null);

  const playerRef = useRef<CountdownPlayer | null>(null);
  if (!playerRef.current) playerRef.current = new CountdownPlayer();

  const mapRef = useRef<RegionMap | null>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  const stationsRef = useRef<StationTuple[]>([]);
  const stationsRevRef = useRef(-1);
  const spokenRef = useRef({ quake: "", announced: false, arrived: false, lastSec: -1 });
  const prevEtaRef = useRef<{ uid: string; sSec: number } | null>(null);
  const lastCinemaFocusRef = useRef<{ key: string; at: number; radiusKm: number; lat: number; lon: number } | null>(null);
  const wasInActionRef = useRef(false);
  const centredRef = useRef(false);
  const triedAutoDiscoverRef = useRef(false);

  // 1 Hz UI clock for live 24h time and data-freshness checks
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // --- static data -----------------------------------------------------------
  useEffect(() => {
    loadCapitals()
      .then(setCapitals)
      .catch(() => setCapitals({ type: "FeatureCollection", features: [] }));
    fetch("/geo/centers.json")
      .then((r) => r.json())
      .then(setRegionCenters)
      .catch(() => undefined);
  }, []);

  // --- settings persistence --------------------------------------------------
  useEffect(() => {
    loadSettings()
      .then((s) => setSettings(s))
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (!loaded) return;
    saveSettings(settings).catch(() => undefined);
  }, [settings, loaded]);

  // --- proxy discovery -------------------------------------------------------
  const runDiscovery = useCallback(async (applyIfFound = true, manual = true) => {
    setDiscovering(true);
    if (manual) setDiscoveryNote(null);
    try {
      const res = await discoverProxy();
      if (res.found && res.reachable) {
        if (applyIfFound) {
          setSettings((prev) => ({ ...prev, server: res.found as string }));
          setDraftServer(res.found);
          setError(null);
        }
        setDiscoveryNote(null);
        return;
      }
      if (res.note) {
        setDiscoveryNote(res.note);
      } else if (manual) {
        setDiscoveryNote("No se encontró proxy en localhost:8720 ni por UDP (puerto 8730).");
      }
    } catch {
      if (manual) {
        setDiscoveryNote("No se pudo ejecutar la búsqueda en LAN.");
      }
    } finally {
      setDiscovering(false);
    }
  }, []);

  // --- live HTTP status polling ----------------------------------------------
  useEffect(() => {
    if (!loaded) return;
    let stop = false;
    let timerId: number | undefined;
    let fails = 0;

    const tick = async () => {
      try {
        const s = await fetchStatus(settings.server);
        if (!stop) {
          fails = 0;
          setStatus(s);
          setLastStatusAt(Date.now());
          setError(null);
          setDiscoveryNote(null);
        }
      } catch (e) {
        if (!stop) {
          fails += 1;
          setError(e instanceof Error ? e.message : String(e));
          if (fails === 2 && !triedAutoDiscoverRef.current) {
            triedAutoDiscoverRef.current = true;
            runDiscovery(true, false);
          }
        }
      }
      if (!stop) timerId = window.setTimeout(tick, 1000);
    };

    tick();
    return () => {
      stop = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [settings.server, loaded, runDiscovery]);

  // --- live GlobalQuake v15 native stream polling ----------------------------
  useEffect(() => {
    if (!loaded) return;
    let stop = false;
    let timerId: number | undefined;
    stationsRevRef.current = -1;

    const tick = async () => {
      try {
        const feed = await fetchLiveFeed(settings.server, stationsRevRef.current);
        if (!stop) {
          if (feed.stations) {
            stationsRef.current = feed.stations;
            stationsRevRef.current = feed.stations_rev;
            mapRef.current?.setStations(stationsRef.current, settings.showStations);
          }
          setLiveFeed(feed);
          if (feed.connected) {
            setLastFeedAt(Date.now());
          }
        }
      } catch {
        // retry silently; HTTP status surfaces connection health
      }
      if (!stop) timerId = window.setTimeout(tick, 400);
    };

    tick();
    return () => {
      stop = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [settings.server, loaded]);

  // --- the map ---------------------------------------------------------------
  useEffect(() => {
    if (!capitals || !mapEl.current) return;
    let cancelled = false;
    RegionMap.create(mapEl.current, capitals)
      .then((map) => {
        if (cancelled) {
          map.destroy();
          return;
        }
        map.onHover = setHover;
        map.onStationHover = setStationHover;
        map.onSelectQuake = setSelectedQuakeId;
        map.onPickHome = (lat, lon) => {
          setSettings((prev) => ({ ...prev, homeLat: lat, homeLon: lon }));
          setDraftLat(String(lat));
          setDraftLon(String(lon));
          setPickingHome(false);
        };
        map.onUserCameraMove = () => {
          setCinemaPausedUntil(Date.now() + 25_000);
        };
        mapRef.current = map;
        setMapReady(true);
      })
      .catch((e) => setMapError(String((e as Error)?.message ?? e)));
    return () => {
      cancelled = true;
      mapRef.current?.destroy();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [capitals]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setPickMode(pickingHome);
  }, [mapReady, pickingHome]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setStations(stationsRef.current, settings.showStations);
  }, [mapReady, settings.showStations]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setClusters(liveFeed?.clusters ?? []);
  }, [mapReady, liveFeed?.clusters]);

  useEffect(() => {
    playerRef.current!.onSpeak = (names) => {
      const text = phraseText(names);
      if (text) {
        setSpokenText(text);
        setSpokenGloss(phraseGlossEs(names));
        console.log("vrem-spoken: " + text);
      }
    };
  }, []);

  // --- worldwide live earthquakes (drill + GlobalQuake native + HTTP live) ----
  const liveQuakes = useMemo<Quake[]>(() => {
    const out: Quake[] = [];
    if (drill) out.push(drill);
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
  }, [drill, status?.earthquakes, liveFeed?.quakes]);

  const isDrill = !!drill && liveQuakes[0] === drill;

  // --- home threat gate (EEW banner + spoken countdown) ----------------------
  const homeQuake = useMemo(() => {
    if (drill) return drill;
    const now = Date.now();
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
    const at = Date.now();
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

  const homeEewGate =
    !!homeQuake &&
    !!countdown &&
    (isDrill || countdown.valid);

  // animation clock runs whenever ANY live earthquake is propagating waves anywhere
  useEffect(() => {
    if (liveQuakes.length === 0) return;
    const id = window.setInterval(() => setClock((n) => n + 1), 100);
    return () => window.clearInterval(id);
  }, [liveQuakes.length]);

  const stopDrill = useCallback(() => {
    playerRef.current?.stopAll();
    (window as unknown as { __vremDrill?: string }).__vremDrill = "stopped";
    setDrill(null);
    setSpokenText("");
    setSpokenGloss("");
    spokenRef.current = { quake: "", announced: false, arrived: false, lastSec: -1 };
  }, []);

  useEffect(() => {
    if (isDrill && countdown && countdown.sSec < -DRILL_LINGER_SEC) {
      console.log("vrem-drill: done");
      (window as unknown as { __vremDrill?: string }).__vremDrill = "done";
      playerRef.current?.stopAll();
      setDrill(null);
      setSpokenText("");
      setSpokenGloss("");
      spokenRef.current = { quake: "", announced: false, arrived: false, lastSec: -1 };
    }
  }, [isDrill, countdown]);

  // --- spoken countdown (for Home EEW / Drill) -------------------------------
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
  }, [homeEewGate, homeQuake, countdown, settings.volume, settings.sound, settings.longCountdown]);

  // --- home marker, alert radius ring & initial view -------------------------
  useEffect(() => {
    if (!mapReady || !loaded) return;
    const first = !centredRef.current;
    centredRef.current = true;
    mapRef.current?.setHome(
      settings.homeLat,
      settings.homeLon,
      settings.maxKm,
      first ? settings.defaultView : "none",
    );
  }, [mapReady, loaded, settings.homeLat, settings.homeLon, settings.maxKm, settings.defaultView]);

  // --- multi-quake TREM intensity choropleth ---------------------------------
  const regionStyles = useMemo(() => {
    if (liveQuakes.length === 0 || regionCenters.length === 0) return null;
    const best = new Map<string, { shindo: number; style: RegionStyle & { label?: string } }>();
    for (const eq of liveQuakes) {
      const depth = Math.max(eq.depth || 10, 1);
      const maxR = visualWaveRadiusKm({ lat: eq.lat, lon: eq.lon, depth, mag: eq.magnitude });
      const maxDeg = Math.min(28, maxR / 111.32 + 2);
      const epicenter = { lat: eq.lat, lon: eq.lon };
      for (const r of regionCenters) {
        if (Math.abs(r.lat - eq.lat) > maxDeg) continue;
        const s = estimateShaking(epicenter, { lat: r.lat, lon: r.lon }, depth, eq.magnitude);
        if (s.shindo < 0.5) continue;
        const prev = best.get(r.id);
        if (prev && prev.shindo >= s.shindo) continue;
        const color = shindoColor(s.shindo);
        if (!color) continue;
        const level = intensityFloatToMmi(s.shindo);
        best.set(r.id, {
          shindo: s.shindo,
          style: {
            color,
            alpha: shindoAlpha(s.shindo),
            label: `Intensidad ${mmiRoman(level)} · ${gcdKm(epicenter.lat, epicenter.lon, r.lat, r.lon).toFixed(0)} km`,
          },
        });
      }
    }
    if (best.size === 0) return null;
    const styles = new Map<string, RegionStyle & { label?: string }>();
    for (const [id, v] of best) styles.set(id, v.style);
    return styles;
  }, [liveQuakes, regionCenters]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setChoropleth(regionStyles);
  }, [mapReady, regionStyles]);

  // --- expanding P / S wavefronts for ALL live quakes worldwide --------------
  const waveRings = useMemo<WaveRingSpec[]>(() => {
    if (liveQuakes.length === 0) return [];
    const now = Date.now();
    const rings: WaveRingSpec[] = [];
    for (const eq of liveQuakes) {
      const elapsed = (now - eq.origin) / 1000;
      const depth = Math.max(eq.depth || 10, 1);
      const maxR = visualWaveRadiusKm({ lat: eq.lat, lon: eq.lon, depth, mag: eq.magnitude });
      const pR = Math.min(radiusForTravel(depth, elapsed, "P"), maxR);
      const sR = Math.min(radiusForTravel(depth, elapsed, "S"), maxR);
      const fade = (r: number) => (maxR > 0 && r > 0 ? Math.max(0.08, 1 - r / maxR) : 0);
      if (pR > 0) rings.push({ lat: eq.lat, lon: eq.lon, wave: "P", radiusKm: pR, alpha: fade(pR) });
      if (sR > 0) rings.push({ lat: eq.lat, lon: eq.lon, wave: "S", radiusKm: sR, alpha: fade(sR) });
    }
    return rings;
  }, [liveQuakes, clock]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setMultiWaves(waveRings);
  }, [mapReady, waveRings]);

  // --- cinematic mode timer & camera director --------------------------------
  useEffect(() => {
    if (!settings.cinematicMode) {
      setCinemaTargetLabel(null);
      return;
    }
    const id = window.setInterval(() => setCinemaCycleTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [settings.cinematicMode]);

  useEffect(() => {
    if (!mapReady || !settings.cinematicMode || pickingHome || showSettings) return;
    const now = Date.now();

    // Priority 1: Home EEW or active drill always overrides manual pause
    if (homeEewGate && homeQuake) {
      const key = `home:${String(homeQuake.uuid ?? homeQuake.origin)}`;
      const prev = lastCinemaFocusRef.current;
      const movedKm = prev ? gcdKm(prev.lat, prev.lon, homeQuake.lat, homeQuake.lon) : Infinity;
      if (!prev || prev.key !== key || movedKm > 25) {
        lastCinemaFocusRef.current = {
          key,
          at: now,
          radiusKm: 0,
          lat: homeQuake.lat,
          lon: homeQuake.lon,
        };
        wasInActionRef.current = true;
        mapRef.current?.focus(homeQuake.lat, homeQuake.lon, settings.homeLat, settings.homeLon);
      }
      setCinemaTargetLabel(isDrill ? "Simulación" : "Alerta en casa");
      return;
    }

    if (now < cinemaPausedUntil) {
      setCinemaTargetLabel("Pausa manual");
      return;
    }

    // Priority 2: Active worldwide earthquakes
    if (liveQuakes.length > 0) {
      const sorted = [...liveQuakes].sort((a, b) => b.magnitude - a.magnitude);
      const q = sorted[Math.floor(cinemaCycleTick / 12) % sorted.length];
      const depth = Math.max(q.depth || 10, 1);
      const elapsed = Math.max(0, (now - q.origin) / 1000);
      const sR = Math.min(
        radiusForTravel(depth, elapsed, "S"),
        visualWaveRadiusKm({ lat: q.lat, lon: q.lon, depth, mag: q.magnitude }),
      );
      const key = `quake:${String(q.uuid ?? q.origin)}`;
      const prev = lastCinemaFocusRef.current;
      const movedKm = prev ? gcdKm(prev.lat, prev.lon, q.lat, q.lon) : Infinity;
      if (
        !prev ||
        prev.key !== key ||
        movedKm > 25 ||
        (now - prev.at > 10_000 && Math.abs(sR - prev.radiusKm) > 180)
      ) {
        lastCinemaFocusRef.current = { key, at: now, radiusKm: sR, lat: q.lat, lon: q.lon };
        wasInActionRef.current = true;
        mapRef.current?.focusAction(q.lat, q.lon, Math.max(120, sR));
      }
      setCinemaTargetLabel(`M${q.magnitude.toFixed(1)} · ${q.region ?? "Sismo activo"}`);
      return;
    }

    // Priority 3: GlobalQuake early detection clusters
    const clusters = liveFeed?.clusters ?? [];
    if (clusters.length > 0) {
      const top = [...clusters].sort((a, b) => b.level - a.level)[0];
      const key = `cluster:${top.uuid}`;
      const prev = lastCinemaFocusRef.current;
      const movedKm = prev ? gcdKm(prev.lat, prev.lon, top.lat, top.lon) : Infinity;
      if (!prev || prev.key !== key || movedKm > 25) {
        lastCinemaFocusRef.current = { key, at: now, radiusKm: 90, lat: top.lat, lon: top.lon };
        wasInActionRef.current = true;
        mapRef.current?.focusAction(top.lat, top.lon, 90);
      }
      setCinemaTargetLabel(`Cluster nivel ${top.level}`);
      return;
    }

    // Priority 4: Quiet world — return gracefully after 16s
    setCinemaTargetLabel(null);
    if (wasInActionRef.current && lastCinemaFocusRef.current && now - lastCinemaFocusRef.current.at > 16_000) {
      wasInActionRef.current = false;
      lastCinemaFocusRef.current = null;
      if (settings.defaultView === "home") {
        mapRef.current?.recenterHome(settings.homeLat, settings.homeLon);
      } else {
        mapRef.current?.setViewWorld();
      }
    }
  }, [
    mapReady,
    settings.cinematicMode,
    settings.defaultView,
    settings.homeLat,
    settings.homeLon,
    pickingHome,
    showSettings,
    homeEewGate,
    homeQuake,
    isDrill,
    cinemaPausedUntil,
    liveQuakes,
    liveFeed?.clusters,
    cinemaCycleTick,
  ]);

  // Detect ETA increase on revisions so we surface "Recalculando"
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

  const archivedValid = useMemo(
    () => (status?.archived ?? []).filter((q) => Number.isFinite(q.magnitude)),
    [status?.archived],
  );

  const archivedFiltered = useMemo(
    () =>
      minMagFilter > 0
        ? archivedValid.filter((q) => q.magnitude >= minMagFilter)
        : archivedValid,
    [archivedValid, minMagFilter],
  );

  const archivedLocal = useMemo(
    () =>
      archivedFiltered
        .filter((q) => gcdKm(settings.homeLat, settings.homeLon, q.lat, q.lon) <= settings.maxKm)
        .slice(0, 60),
    [archivedFiltered, settings.homeLat, settings.homeLon, settings.maxKm],
  );

  const archivedAll = useMemo(() => archivedFiltered.slice(0, 50), [archivedFiltered]);

  const archived = quakeScope === "local" ? archivedLocal : archivedAll;

  const archivedRowsWithHeaders = useMemo(() => {
    const out: Array<{ type: "day"; label: string } | { type: "quake"; quake: Quake; id: string }> = [];
    let lastDay = "";
    archived.forEach((q, i) => {
      const day = dayGroupLabel(q.origin, nowMs);
      if (day !== lastDay) {
        out.push({ type: "day", label: day });
        lastDay = day;
      }
      out.push({ type: "quake", quake: q, id: quakeId(q, i) });
    });
    return out;
  }, [archived, nowMs]);

  const mapQuakes = useMemo<MapQuake[]>(() => {
    const list: MapQuake[] = [];
    for (const q of liveQuakes) {
      const id = String(q.uuid ?? `live-${q.origin}`);
      const depthStr = Number.isFinite(q.depth) ? q.depth.toFixed(0) : "—";
      const qIsDrill = !!drill && q === drill;
      list.push({
        id,
        lat: q.lat,
        lon: q.lon,
        magnitude: q.magnitude,
        title: qIsDrill
          ? `SIMULACIÓN · M${q.magnitude.toFixed(1)}`
          : `M${q.magnitude.toFixed(1)} — EN CURSO`,
        detail: `${q.region ?? q.source ?? "Epicentro"} · ${gcdKm(settings.homeLat, settings.homeLon, q.lat, q.lon).toFixed(0)} km de casa`,
        subdetail: `Prof. ${depthStr} km`,
        active: true,
        drill: qIsDrill,
        selected: selectedQuakeId === id,
      });
    }
    return list;
  }, [liveQuakes, drill, selectedQuakeId, settings.homeLat, settings.homeLon]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setQuakes(mapQuakes);
  }, [mapReady, mapQuakes]);

  // --- drill: press T --------------------------------------------------------
  const startDrill = useCallback(() => {
    const spec = makeDrill({ lat: settings.homeLat, lon: settings.homeLon }, 45);
    console.log(
      `vrem-drill: start M${spec.quake.magnitude} at ${spec.distanceKm.toFixed(0)} km, S wave reaches home in ~${spec.sTravelSec} s`,
    );
    (window as unknown as { __vremDrill?: string }).__vremDrill = "running";
    playerRef.current?.stopAll();
    playerRef.current!.init().catch(() => undefined);
    lastCinemaFocusRef.current = null;
    spokenRef.current = { quake: "", announced: false, arrived: false, lastSec: -1 };
    setSpokenText("");
    setSpokenGloss("");
    setDrill(spec.quake);
  }, [settings.homeLat, settings.homeLon]);

  const toggleDrillRef = useRef(() => {});
  toggleDrillRef.current = () => {
    if (isDrill) stopDrill();
    else startDrill();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") {
        if (showSettings) setShowSettings(false);
        else if (pickingHome) setPickingHome(false);
        else if (isDrill) stopDrill();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const k = e.key.toLowerCase();
      if (k === "t") toggleDrillRef.current();
      else if (k === "c") setSettings((prev) => ({ ...prev, cinematicMode: !prev.cinematicMode }));
      else if (k === "s") setSettings((prev) => ({ ...prev, sound: !prev.sound }));
      else if (k === "l") setShowLegend((v) => !v);
      else if (k === "h") mapRef.current?.recenterHome(settings.homeLat, settings.homeLon);
      else if (k === "w") mapRef.current?.setViewWorld();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showSettings, pickingHome, isDrill, stopDrill, settings.homeLat, settings.homeLon]);

  useEffect(() => {
    const unlock = () => playerRef.current?.init().catch(() => undefined);
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  // --- settings modal helpers ------------------------------------------------
  const openSettings = () => {
    setDraftServer(settings.server);
    setDraftLat(String(settings.homeLat));
    setDraftLon(String(settings.homeLon));
    setDraftMinMag(String(settings.minMag));
    setDraftMaxKm(String(settings.maxKm));
    setDraftError(null);
    setShowSettings(true);
  };

  const applyDraftSettings = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const normServer = normalizeServerInput(draftServer);
    const lat = Number(draftLat);
    const lon = Number(draftLon);
    const minMag = Number(draftMinMag);
    const maxKm = Number(draftMaxKm);

    if (!normServer) {
      setDraftError("Ingresa la dirección IP o host del proxy (ej. 192.168.100.40:8720).");
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setDraftError("La latitud debe estar entre -90 y 90.");
      return;
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      setDraftError("La longitud debe estar entre -180 y 180.");
      return;
    }
    if (!Number.isFinite(minMag) || minMag < 0 || minMag > 9.5) {
      setDraftError("La magnitud mínima debe estar entre 0 y 9.5.");
      return;
    }
    if (!Number.isFinite(maxKm) || maxKm < 20 || maxKm > 10000) {
      setDraftError("El radio de alerta debe estar entre 20 y 10000 km.");
      return;
    }

    const next = sanitizeSettings({
      ...settings,
      server: normServer,
      homeLat: lat,
      homeLon: lon,
      minMag,
      maxKm,
    });
    setSettings(next);
    setDraftError(null);
    setShowSettings(false);
    mapRef.current?.recenterHome(next.homeLat, next.homeLon);
  };

  const isConnected = !error || !!liveFeed?.connected;
  const dotStateClass = isDrill
    ? "is-drill"
    : homeEewGate || liveQuakes.length > 0
      ? "is-alert"
      : isConnected && (status !== null || !!liveFeed?.connected)
        ? "is-online"
        : "is-offline";

  const activeCount = liveFeed?.connected
    ? liveFeed.active_stations
    : (status?.stations_with_data ?? 0);
  const totalCount =
    liveFeed?.connected && liveFeed.station_count > 0
      ? liveFeed.station_count
      : (status?.stations ?? 0);
  const stationsLabel = status || liveFeed?.connected ? `${activeCount}/${totalCount} est.` : "— est.";
  const detectorLabel = liveFeed?.connected
    ? "GQ Live · 38000"
    : status
      ? status.detector
        ? "Motor nativo"
        : "Motor Python"
      : "Sin telemetría";

  const latestUpdateAt = Math.max(lastStatusAt ?? 0, lastFeedAt ?? 0);
  const freshnessSec = latestUpdateAt > 0 ? Math.max(0, Math.floor((nowMs - latestUpdateAt) / 1000)) : null;
  const httpAgeSec = lastStatusAt !== null ? Math.max(0, Math.floor((nowMs - lastStatusAt) / 1000)) : null;
  const isStale = freshnessSec !== null && freshnessSec > 15;
  const isOffline = !!error && !liveFeed?.connected;
  const isDegraded = isOffline || isStale;
  const hasTopStrip = isDrill || isDegraded;

  const isCinemaPaused = settings.cinematicMode && nowMs < cinemaPausedUntil && !homeEewGate;
  const primaryGlobalQuake =
    !homeEewGate && liveQuakes.length > 0 ? liveQuakes[liveCardIdx % liveQuakes.length] : null;
  const topCluster =
    !homeEewGate && !primaryGlobalQuake && (liveFeed?.clusters.length ?? 0) > 0
      ? [...(liveFeed?.clusters ?? [])].sort((a, b) => b.level - a.level)[0]
      : null;

  const cardQuake = homeEewGate && homeQuake ? homeQuake : primaryGlobalQuake;
  const cardCountdown = useMemo(() => {
    if (!cardQuake) return null;
    if (homeEewGate && homeQuake && countdown && cardQuake === homeQuake) return countdown;
    const at = Date.now();
    return {
      ...computeCountdown(
        {
          lat: cardQuake.lat,
          lon: cardQuake.lon,
          depth: cardQuake.depth,
          mag: cardQuake.magnitude,
        },
        { lat: settings.homeLat, lon: settings.homeLon },
        (at - cardQuake.origin) / 1000,
      ),
      at,
    };
  }, [cardQuake, homeEewGate, homeQuake, countdown, settings.homeLat, settings.homeLon, clock]);

  const cardMmi = cardCountdown ? intensityFloatToMmi(cardCountdown.intensityFloat) : 0;
  const cardMmiStyle = mmiStyle(cardMmi);

  type CardTier = "drill" | "strong" | "warning" | "advisory" | "detected" | "cluster";
  const cardTier: CardTier | null = cardQuake
    ? isDrill
      ? "drill"
      : !homeEewGate
        ? "detected"
        : cardMmi >= 6
          ? "strong"
          : cardMmi >= 4
            ? "warning"
            : "advisory"
    : topCluster
      ? "cluster"
      : null;

  const cardStateLabel =
    cardTier === "drill"
      ? "SIMULACRO"
      : cardTier === "strong"
        ? "Sacudida fuerte"
        : cardTier === "warning"
          ? "¡Alerta sísmica!"
          : cardTier === "advisory"
            ? "Alerta temprana"
            : cardTier === "cluster"
              ? "Cluster en detección"
              : "Sismo detectado";

  const etaRecalculating = nowMs < etaRecalcUntil;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className={`brand-dot ${dotStateClass}`} />
          <span className="brand-name">
            VREM <b>EEW</b>
          </span>
        </div>

        <div className="stats">
          <span className="stat-pill">
            <IconRadio />
            <span>{stationsLabel}</span>
          </span>
          <span className="stat-pill is-secondary">
            <IconCpu />
            <span>{detectorLabel}</span>
          </span>
          <span className="stat-pill is-secondary">
            <IconActivity />
            <span>{(status?.engine?.records ?? 0).toLocaleString()} rec</span>
          </span>

          <div
            className={`conn-pill ${isConnected && !isStale && (status !== null || liveFeed?.connected) ? "is-ok" : "is-bad"}`}
            title={
              isConnected && (status !== null || liveFeed?.connected)
                ? `Conectado a ${settings.server}`
                : `Sin conexión con ${settings.server}`
            }
          >
            <span>
              {isConnected && (status !== null || liveFeed?.connected)
                ? settings.server
                : `Sin conexión · ${settings.server}`}
            </span>
            {error && !liveFeed?.connected && (
              <button
                type="button"
                className="conn-find-btn"
                onClick={() => runDiscovery(true, true)}
                disabled={discovering}
                title="Buscar proxy gqproxy en localhost o en la red local (UDP 8730)"
              >
                <IconSearch />
                {discovering ? "Buscando…" : "Buscar"}
              </button>
            )}
          </div>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className={`ghost ${settings.cinematicMode ? (isCinemaPaused ? "is-cinema-paused" : "is-active-toggle") : ""}`}
            onClick={() => {
              if (isCinemaPaused) {
                setCinemaPausedUntil(0);
                lastCinemaFocusRef.current = null;
              } else {
                setSettings((prev) => ({ ...prev, cinematicMode: !prev.cinematicMode }));
              }
            }}
            title={
              isCinemaPaused
                ? "Cinemático en pausa por movimiento manual (clic para reanudar · C)"
                : "Modo cinemático: enfoca automáticamente zonas con actividad sísmica (C)"
            }
          >
            <IconVideo />
            <span>{isCinemaPaused ? "Pausa" : "Cinemático"}</span>
          </button>

          <button
            type="button"
            className={`ghost is-secondary-btn ${settings.showStations ? "is-active-toggle" : ""}`}
            onClick={() => setSettings((prev) => ({ ...prev, showStations: !prev.showStations }))}
            title="Mostrar u ocultar las estaciones sísmicas de GlobalQuake"
          >
            <IconRadio />
            <span>Estaciones</span>
          </button>

          <button
            type="button"
            className={isDrill ? "btn-drill-stop" : "ghost"}
            onClick={() => (isDrill ? stopDrill() : startDrill())}
            title="Ensayo completo: sismo simulado, ondas P/S, colores por estado y cuenta hablada (T)"
          >
            {isDrill ? <IconStop /> : <IconPlay />}
            <span>{isDrill ? "Detener (T)" : "Simular (T)"}</span>
          </button>

          <button
            type="button"
            className={`ghost icon-btn ${!settings.sound ? "is-muted" : ""}`}
            onClick={() => setSettings((prev) => ({ ...prev, sound: !prev.sound }))}
            title={settings.sound ? "Silenciar audio hablado (S)" : "Activar audio hablado (S)"}
            aria-label={settings.sound ? "Silenciar audio hablado" : "Activar audio hablado"}
          >
            {settings.sound ? <IconVolumeOn /> : <IconVolumeOff />}
          </button>

          <button type="button" className="ghost" onClick={openSettings}>
            <IconSliders />
            <span>Ajustes</span>
          </button>
        </div>
      </header>

      <main className="content">
        <div className="map-wrap">
          <div ref={mapEl} className="map-canvas" />

          {isDrill && (
            <div className="drill-top-band" role="status">
              <IconFlask />
              <span>SIMULACRO — esto no es un sismo real · Esc o Detener para finalizar</span>
            </div>
          )}

          {!isDrill && isDegraded && (
            <div className="degraded-banner" role="status">
              <IconAlert />
              <span>
                {isOffline
                  ? `Sin conexión con el proxy${freshnessSec !== null ? ` — último dato ${formatAgeEs(freshnessSec)}` : ""}`
                  : `Datos desactualizados — ${formatAgeEs(freshnessSec ?? 0)}`}
              </span>
              <button
                type="button"
                className="degraded-action"
                onClick={() => runDiscovery(true, true)}
                disabled={discovering}
              >
                {discovering ? "Buscando…" : "Reintentar"}
              </button>
            </div>
          )}

          {mapReady && (
            <div className="view-switcher">
              <button
                type="button"
                className="view-btn"
                onClick={() => {
                  setCinemaPausedUntil(Date.now() + 25_000);
                  mapRef.current?.setViewWorld();
                }}
                title="Vista global del mapa sísmico (W)"
              >
                <IconGlobe />
                <span>Mundo</span>
              </button>
              <button
                type="button"
                className="view-btn"
                onClick={() => {
                  setCinemaPausedUntil(Date.now() + 25_000);
                  mapRef.current?.recenterHome(settings.homeLat, settings.homeLon);
                }}
                title="Centrar mapa en tu ubicación de casa (H)"
              >
                <IconCrosshair />
                <span>Casa</span>
              </button>
            </div>
          )}

          {pickingHome && (
            <div className="pick-banner">
              <span>Haz clic en el mapa para fijar tu ubicación · Esc cancelar</span>
              <button type="button" className="pick-cancel-btn" onClick={() => setPickingHome(false)}>
                Cancelar
              </button>
            </div>
          )}

          {cardTier && !pickingHome && (
            <section
              className={`alert-card is-${cardTier}${hasTopStrip ? " below-strip" : ""}`}
              role="status"
              aria-live={cardTier === "warning" || cardTier === "strong" ? "assertive" : "polite"}
            >
              <div className={`alert-header is-${cardTier}`}>
                <div className="alert-header-left">
                  {cardTier === "drill" ? <IconFlask /> : <IconAlert />}
                  <span className="alert-state-word">{cardStateLabel}</span>
                  {cardQuake && typeof cardQuake.revision === "number" && cardQuake.revision > 0 && (
                    <span className="alert-report-tag">Informe {cardQuake.revision}</span>
                  )}
                </div>

                <div className="alert-header-right">
                  {!homeEewGate && liveQuakes.length > 1 && (
                    <button
                      type="button"
                      className="alert-header-btn"
                      onClick={() => setLiveCardIdx((n) => (n + 1) % liveQuakes.length)}
                      title="Ver otro sismo activo"
                    >
                      {(liveCardIdx % liveQuakes.length) + 1}/{liveQuakes.length}
                    </button>
                  )}
                  <button
                    type="button"
                    className="alert-header-btn"
                    onClick={() => setSettings((prev) => ({ ...prev, sound: !prev.sound }))}
                    title={settings.sound ? "Silenciar audio" : "Activar audio"}
                    aria-label={settings.sound ? "Silenciar audio" : "Activar audio"}
                  >
                    {settings.sound ? <IconVolumeOn /> : <IconVolumeOff />}
                  </button>
                  {isDrill && (
                    <button type="button" className="alert-header-btn is-stop" onClick={stopDrill}>
                      Detener
                    </button>
                  )}
                </div>
              </div>

              {cardQuake && cardCountdown ? (
                <div className="alert-body">
                  <div className="alert-hero-row">
                    <div
                      className="mmi-hero-badge"
                      style={{ backgroundColor: cardMmiStyle.bg, color: cardMmiStyle.fg }}
                      title={`Intensidad estimada en casa: MMI ${mmiRoman(cardMmi)} (${cardMmiStyle.labelEs})`}
                    >
                      <span className="mmi-scale-lbl">MMI</span>
                      <span className="mmi-roman-val">{mmiRoman(cardMmi)}</span>
                      <span className="mmi-tier-word">{cardMmiStyle.labelEs}</span>
                    </div>

                    <div className="alert-hero-right">
                      <div className="alert-place" title={cardQuake.region ?? cardQuake.source ?? "Epicentro"}>
                        {cardQuake.region ?? cardQuake.source ?? "Epicentro detectado"}
                      </div>
                      <div className="alert-mmi-desc">
                        {cardMmi > 0 ? mmiDescription(cardMmi) : "Sin sacudida perceptible en casa"}
                      </div>

                      {homeEewGate || isDrill ? (
                        <div className="ps-boxes">
                          <div className="ps-box is-p">
                            <span className="ps-lbl">Onda P</span>
                            <span className="ps-val">
                              {cardCountdown.pSec > 0 ? `${Math.ceil(cardCountdown.pSec)} s` : "Llegó"}
                            </span>
                          </div>
                          <div
                            className={
                              "ps-box is-s" +
                              (cardCountdown.sSec > 0 && cardCountdown.sSec <= 10 ? " is-urgent" : "")
                            }
                          >
                            <span className="ps-lbl">
                              Onda S{etaRecalculating ? " · recalculando" : ""}
                            </span>
                            <span className="ps-val">
                              {cardCountdown.sSec > 0
                                ? `${Math.ceil(cardCountdown.sSec)} s`
                                : cardCountdown.sSec >= -6
                                  ? "Ya llegó"
                                  : "En curso"}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="ps-boxes">
                          <div className="ps-box is-p">
                            <span className="ps-lbl">Distancia</span>
                            <span className="ps-val">{Math.round(cardCountdown.dist)} km</span>
                          </div>
                          <div className="ps-box is-neutral">
                            <span className="ps-lbl">En curso</span>
                            <span className="ps-val">
                              hace {Math.max(0, Math.round((nowMs - cardQuake.origin) / 1000))} s
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="alert-facts">
                    <div className="fact-cell">
                      <span className="fact-lbl">Magnitud</span>
                      <span className="fact-val">M {cardQuake.magnitude.toFixed(1)}</span>
                    </div>
                    <div className="fact-cell">
                      <span className="fact-lbl">Prof.</span>
                      <span className="fact-val">
                        {Number.isFinite(cardQuake.depth) ? `${Math.round(cardQuake.depth)} km` : "—"}
                      </span>
                    </div>
                    <div className="fact-cell">
                      <span className="fact-lbl">Dist.</span>
                      <span className="fact-val">{Math.round(cardCountdown.dist)} km</span>
                    </div>
                    <div className="fact-cell">
                      <span className="fact-lbl">Hora</span>
                      <span className="fact-val">{formatClock24(cardQuake.origin)}</span>
                    </div>
                  </div>

                  {(isDrill || homeEewGate) && (
                    <div className={`alert-action-line is-${cardTier}`}>
                      {cardTier === "advisory" && cardCountdown.sSec > 0
                        ? "Mantén la calma y aléjate de las ventanas."
                        : "Agáchate, cúbrete y sujétate."}
                    </div>
                  )}

                  {spokenText && (
                    <div className="alert-spoken" aria-hidden="true">
                      <IconVolumeOn />
                      <span>{spokenText}</span>
                      {spokenGloss && <span className="alert-spoken-gloss">· {spokenGloss}</span>}
                    </div>
                  )}

                  <div className="alert-footer">
                    <span className="alert-source-tag">
                      {isDrill
                        ? "Simulacro local"
                        : sourceMetaEs(cardQuake.source).full}
                    </span>
                    <button
                      type="button"
                      className="alert-focus-btn"
                      onClick={() => {
                        setCinemaPausedUntil(0);
                        if (homeEewGate) {
                          mapRef.current?.focus(cardQuake.lat, cardQuake.lon, settings.homeLat, settings.homeLon);
                        } else {
                          mapRef.current?.focusAction(cardQuake.lat, cardQuake.lon, 280);
                        }
                      }}
                    >
                      Enfocar
                    </button>
                  </div>
                </div>
              ) : (
                topCluster && (
                  <div className="alert-body">
                    <div className="alert-place">
                      Posible actividad sísmica · Nivel {topCluster.level}
                    </div>
                    <div className="alert-footer">
                      <span className="alert-source-tag">Detección preliminar GlobalQuake · No oficial</span>
                      <button
                        type="button"
                        className="alert-focus-btn"
                        onClick={() => {
                          setCinemaPausedUntil(0);
                          mapRef.current?.focusAction(topCluster.lat, topCluster.lon, 90);
                        }}
                      >
                        Enfocar
                      </button>
                    </div>
                  </div>
                )
              )}
            </section>
          )}

          {!mapReady && !mapError && <div className="map-note">Cargando el mapa…</div>}
          {mapError && (
            <div className="map-note map-note-error">
              No se pudo iniciar el mapa.
              <br />
              <small>{mapError}</small>
            </div>
          )}

          {(stationHover || hover) && (
            <div className={`hover-card${hasTopStrip ? " below-strip" : ""}`}>
              {stationHover ? (
                <>
                  <div className="hover-top">
                    <span className="hover-name">{stationHover.code}</span>
                    <span className={`hover-iso ${stationHover.eventMode ? "is-event" : ""}`}>
                      {stationHover.eventMode
                        ? "EVENTO"
                        : stationHover.hasData
                          ? "EN LÍNEA"
                          : "SIN DATOS"}
                    </span>
                  </div>
                  <div className="hover-meta">
                    Ratio STA/LTA {stationHover.ratio.toFixed(2)}
                  </div>
                </>
              ) : (
                hover && (
                  <>
                    <div className="hover-top">
                      <span className="hover-name">{hover.name || "—"}</span>
                      {hover.iso && <span className="hover-iso">{hover.iso}</span>}
                    </div>
                    <div className="hover-meta">
                      {hover.lngLat &&
                        `${gcdKm(settings.homeLat, settings.homeLon, hover.lngLat.lat, hover.lngLat.lon).toFixed(0)} km de casa`}
                      {hover.intensity && ` · ${hover.intensity}`}
                    </div>
                  </>
                )
              )}
            </div>
          )}

          <div className="legend-dock">
            <button
              type="button"
              className="legend-toggle"
              onClick={() => setShowLegend((v) => !v)}
              aria-expanded={showLegend}
              title="Mostrar u ocultar leyenda (L)"
            >
              <span>Leyenda</span>
              <span className="legend-chevron">{showLegend ? "▾" : "▸"}</span>
            </button>

            {showLegend && (
              <div className="map-legend" aria-label="Leyenda sísmica y de estaciones">
                <div className="legend-row">
                  <span className="legend-title">Est.</span>
                  {STATION_LEGEND.map((item) => (
                    <span key={item.label} className="legend-chip">
                      <span className="legend-tri" style={{ backgroundColor: item.color }} />
                      {item.label}
                    </span>
                  ))}
                </div>
                <div className="legend-row legend-waves">
                  <span className="legend-chip">
                    <span className="legend-line is-p" />
                    Onda P
                  </span>
                  <span className="legend-chip">
                    <span className="legend-line is-s" />
                    Onda S
                  </span>
                  <span className="legend-chip">
                    <span className="legend-x-mark" aria-hidden="true">✕</span>
                    Epicentro
                  </span>
                  <span className="legend-chip">
                    <span className="legend-home-dot" />
                    Tú
                  </span>
                </div>
                <div className="legend-row legend-mmi-row">
                  <span className="legend-title">MMI</span>
                  {MMI_LEGEND.map((item) => (
                    <span
                      key={item.label}
                      className="legend-mmi-chip"
                      style={{ backgroundColor: item.bg, color: item.fg }}
                      title={`MMI ${item.label}: ${item.labelEs}`}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="status-clock-bar" title="Hora local y estado de telemetría">
            <span className="clock-24h">{formatClock24(nowMs)}</span>
            <span className="status-sep" />
            <span
              className="status-light-wrap"
              title={
                httpAgeSec === null
                  ? "HTTP sin respuesta aún"
                  : error
                    ? `HTTP sin conexión (${error})`
                    : `HTTP en vivo · ${formatAgeEs(httpAgeSec)}`
              }
            >
              <span className={`status-light ${error ? "is-down" : isStale ? "is-stale" : lastStatusAt ? "is-live" : "is-idle"}`} />
              <span>HTTP</span>
            </span>
            <span
              className="status-light-wrap"
              title={liveFeed?.connected ? "GlobalQuake stream v15 en vivo (:38000)" : "Stream GlobalQuake desconectado"}
            >
              <span className={`status-light ${liveFeed?.connected ? "is-live" : "is-down"}`} />
              <span>GQ</span>
            </span>
            {freshnessSec !== null && (
              <span className="freshness-txt">{formatAgeEs(freshnessSec)}</span>
            )}
            {settings.cinematicMode && cinemaTargetLabel && (
              <span className="cinema-hud-tag" title="Enfoque actual del modo cinemático">
                {cinemaTargetLabel}
              </span>
            )}
          </div>
        </div>

        <aside className="sidebar">
          <div className="sidebar-head">
            <h2>Sismos recientes</h2>
            <div className="scope-tabs" role="tablist" aria-label="Filtro de sismos">
              <button
                type="button"
                role="tab"
                aria-selected={quakeScope === "all"}
                className={"scope-tab" + (quakeScope === "all" ? " is-active" : "")}
                onClick={() => setQuakeScope("all")}
              >
                Todos ({archivedAll.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={quakeScope === "local"}
                className={"scope-tab" + (quakeScope === "local" ? " is-active" : "")}
                onClick={() => setQuakeScope("local")}
                title={`Sismos dentro de ${settings.maxKm} km de casa`}
              >
                En radio ({archivedLocal.length})
              </button>
            </div>
          </div>

          <div className="filter-bar">
            <div className="mag-filters" role="group" aria-label="Magnitud mínima">
              {[0, 2.5, 4.0].map((m) => (
                <button
                  key={m}
                  type="button"
                  className={"mag-pill" + (minMagFilter === m ? " is-active" : "")}
                  onClick={() => setMinMagFilter(m)}
                >
                  {m === 0 ? "Todas" : `M${m.toFixed(1)}+`}
                </button>
              ))}
            </div>
            {(minMagFilter > 0 || quakeScope === "local") && (
              <span className="filtered-badge">Filtrado</span>
            )}
          </div>

          <div className="quake-list">
            {archivedRowsWithHeaders.map((entry) => {
              if (entry.type === "day") {
                return (
                  <div key={`day-${entry.label}`} className="day-header">
                    {entry.label}
                  </div>
                );
              }
              const q = entry.quake;
              const id = entry.id;
              const depth = Number.isFinite(q.depth) ? Math.max(q.depth, 1) : 10;
              const shaking = estimateShaking(
                { lat: q.lat, lon: q.lon },
                { lat: settings.homeLat, lon: settings.homeLon },
                depth,
                q.magnitude,
              );
              const chipStyle = mmiStyle(shaking.mmi);
              const src = sourceMetaEs(q.source);
              const isSelected = selectedQuakeId === id;
              return (
                <button
                  type="button"
                  key={id}
                  className={"quake-row" + (isSelected ? " is-selected" : "")}
                  onClick={() => {
                    setSelectedQuakeId(id);
                    setCinemaPausedUntil(Date.now() + 25_000);
                    mapRef.current?.focusPoint(q.lat, q.lon, id);
                  }}
                >
                  <span
                    className="mmi-row-chip"
                    style={{ backgroundColor: chipStyle.bg, color: chipStyle.fg }}
                    title={`MMI estimado en tu ubicación: ${mmiRoman(shaking.mmi)} (${chipStyle.labelEs})`}
                  >
                    {mmiRoman(shaking.mmi)}
                  </span>
                  <div className="quake-text">
                    <div className="quake-top">
                      <span className="quake-region">{q.region ?? q.source ?? "—"}</span>
                    </div>
                    <div className="quake-meta">
                      <span>{formatQuakeTime(q.origin)}</span>
                      <span>· {Math.round(gcdKm(settings.homeLat, settings.homeLon, q.lat, q.lon))} km</span>
                      <span>· {Number.isFinite(q.depth) ? `${Math.round(q.depth)} km` : "—"}</span>
                    </div>
                  </div>
                  <div className="quake-right">
                    <span className="quake-mag-val">M {q.magnitude.toFixed(1)}</span>
                    <span className={`quake-source ${src.official ? "is-official" : ""}`}>
                      {src.tag}
                    </span>
                  </div>
                </button>
              );
            })}

            {archivedValid.length === 0 && !isConnected && (
              <div className="empty-card">
                <div className="empty-title">Sin conexión con el proxy</div>
                <div className="empty-sub">
                  No se pudo consultar <code>{settings.server}</code>. Verifica que <code>gqproxy</code> esté encendido.
                </div>
                {discoveryNote && <div className="empty-note">{discoveryNote}</div>}
                <div className="empty-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => runDiscovery(true, true)}
                    disabled={discovering}
                  >
                    <IconSearch />
                    <span>{discovering ? "Buscando en LAN…" : "Buscar proxy en LAN"}</span>
                  </button>
                  <button type="button" className="ghost" onClick={openSettings}>
                    <IconSliders />
                    <span>Abrir ajustes</span>
                  </button>
                  <button type="button" className="ghost" onClick={startDrill}>
                    <IconPlay />
                    <span>Probar simulación (T)</span>
                  </button>
                </div>
              </div>
            )}

            {archived.length === 0 && isConnected && (archivedAll.length > 0 || archivedValid.length > 0) && (
              <div className="empty-card">
                <div className="empty-title">Sin sismos con este filtro</div>
                <div className="empty-sub">
                  Última consulta: {lastStatusAt ? formatClock24(lastStatusAt) : "—"}.
                </div>
                <div className="empty-actions">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setQuakeScope("all");
                      setMinMagFilter(0);
                    }}
                  >
                    Mostrar todos
                  </button>
                </div>
              </div>
            )}

            {archivedValid.length === 0 && isConnected && (
              <div className="empty">
                Sin sismos registrados · actualizado {lastStatusAt ? formatClock24(lastStatusAt) : "ahora"}.
              </div>
            )}
          </div>

          <div className="sidebar-hint">
            <b>T</b> simulacro · <b>C</b> cinemático · <b>S</b> audio · <b>H</b> casa · <b>L</b> leyenda
          </div>
        </aside>
      </main>

      {showSettings && (
        <div className="modal-backdrop" onClick={() => setShowSettings(false)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={applyDraftSettings}>
            <div className="modal-head">
              <h2>Ajustes</h2>
              <button
                type="button"
                className="ghost icon-btn"
                onClick={() => setShowSettings(false)}
                aria-label="Cerrar ajustes"
              >
                <IconClose />
              </button>
            </div>

            <div className="field-group">
              <label htmlFor="proxy-server">Proxy gqproxy (host:puerto)</label>
              <div className="input-with-btn">
                <input
                  id="proxy-server"
                  type="text"
                  value={draftServer}
                  onChange={(e) => setDraftServer(e.target.value)}
                  placeholder="192.168.100.40:8720"
                />
                <button
                  type="button"
                  className="ghost"
                  onClick={() => runDiscovery(true, true)}
                  disabled={discovering}
                >
                  <IconSearch />
                  <span>{discovering ? "Buscando…" : "Buscar en LAN"}</span>
                </button>
              </div>
              {discoveryNote && <div className="field-note">{discoveryNote}</div>}
            </div>

            <div className="field-group">
              <div className="field-label-row">
                <span>Ubicación de referencia (casa)</span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setShowSettings(false);
                    setPickingHome(true);
                  }}
                >
                  <IconCrosshair />
                  <span>Elegir en el mapa</span>
                </button>
              </div>

              <div className="presets-row">
                {HOME_PRESETS.map((city) => (
                  <button
                    type="button"
                    key={city.name}
                    className="preset-chip"
                    onClick={() => {
                      setDraftLat(String(city.lat));
                      setDraftLon(String(city.lon));
                    }}
                  >
                    {city.name}
                  </button>
                ))}
              </div>

              <div className="row">
                <label>
                  Latitud
                  <input
                    type="number"
                    step="0.0001"
                    value={draftLat}
                    onChange={(e) => setDraftLat(e.target.value)}
                  />
                </label>
                <label>
                  Longitud
                  <input
                    type="number"
                    step="0.0001"
                    value={draftLon}
                    onChange={(e) => setDraftLon(e.target.value)}
                  />
                </label>
              </div>
            </div>

            <div className="field-group">
              <div className="field-label-row">
                <span>Perfil de alertas</span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setShowSettings(false);
                    startDrill();
                  }}
                >
                  <IconPlay />
                  <span>Probar alerta</span>
                </button>
              </div>
              <div className="presets-row">
                {THRESHOLD_PRESETS.map((p) => (
                  <button
                    type="button"
                    key={p.label}
                    className={`preset-chip ${Math.abs(Number(draftMinMag) - p.minMag) < 0.05 ? "is-active" : ""}`}
                    onClick={() => {
                      setDraftMinMag(String(p.minMag));
                    }}
                  >
                    {p.label} ({p.desc})
                  </button>
                ))}
              </div>
            </div>

            <div className="row">
              <label>
                Magnitud mínima
                <input
                  type="number"
                  step="0.1"
                  value={draftMinMag}
                  onChange={(e) => setDraftMinMag(e.target.value)}
                />
              </label>
              <label>
                Radio de alerta (km)
                <input
                  type="number"
                  step="10"
                  value={draftMaxKm}
                  onChange={(e) => setDraftMaxKm(e.target.value)}
                />
              </label>
            </div>

            <label>
              Vista inicial del mapa
              <select
                value={settings.defaultView}
                onChange={(e) =>
                  setSettings({ ...settings, defaultView: e.target.value === "home" ? "home" : "world" })
                }
              >
                <option value="world">Mapa mundial (actividad global + estaciones)</option>
                <option value="home">Casa (Venezuela)</option>
              </select>
            </label>

            <label>
              Volumen {Math.round(settings.volume * 100)}%
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.volume}
                onChange={(e) => setSettings({ ...settings, volume: Number(e.target.value) })}
              />
            </label>

            <label className="check">
              <input
                type="checkbox"
                checked={settings.cinematicMode}
                onChange={(e) => setSettings({ ...settings, cinematicMode: e.target.checked })}
              />
              Modo cinemático (enfocar zonas con actividad sísmica)
            </label>

            <label className="check">
              <input
                type="checkbox"
                checked={settings.showStations}
                onChange={(e) => setSettings({ ...settings, showStations: e.target.checked })}
              />
              Mostrar estaciones sísmicas GlobalQuake en el mapa
            </label>

            <label className="check">
              <input
                type="checkbox"
                checked={settings.sound}
                onChange={(e) => setSettings({ ...settings, sound: e.target.checked })}
              />
              Sonido / countdown hablado
            </label>

            <label className="check">
              <input
                type="checkbox"
                checked={settings.longCountdown}
                onChange={(e) => setSettings({ ...settings, longCountdown: e.target.checked })}
              />
              Modo largo (cuenta desde ETAs lejanos, con ticks)
            </label>

            <div className="diag-box">
              <div className="diag-title">Diagnóstico y zona ciega</div>
              <div className="diag-row">
                <span>Punto guardado: {settings.homeLat.toFixed(3)}, {settings.homeLon.toFixed(3)}</span>
                <span>Umbral: M {settings.minMag.toFixed(1)} · {settings.maxKm} km</span>
              </div>
              <div className="diag-row">
                <span>HTTP: {error ? `Sin conexión (${error})` : `En línea (${formatAgeEs(httpAgeSec ?? 0)})`}</span>
                <span>GQ Live: {liveFeed?.connected ? "Conectado" : "Desconectado"}</span>
              </div>
              <p className="diag-note">
                Dentro de ~70 km del epicentro, las ondas sísmicas pueden llegar antes o al mismo tiempo que la alerta (zona ciega). Datos comunitarios — la agencia oficial (FUNVISIS / USGS) prevalece.
              </p>
            </div>

            {draftError && <div className="form-error">{draftError}</div>}

            <div className="modal-actions">
              <button type="button" className="ghost" onClick={() => setShowSettings(false)}>
                Cancelar
              </button>
              <button type="submit" className="btn-primary">
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

import { useRef, useState } from "react";

import { AlertCard } from "@/components/AlertCard";
import { HoverCard } from "@/components/HoverCard";
import { LegendDock } from "@/components/LegendDock";
import { DegradedBanner, DrillBand, MapNotes, PickBanner, ViewSwitcher } from "@/components/MapOverlays";
import { SettingsModal } from "@/components/SettingsModal";
import { Sidebar } from "@/components/Sidebar";
import { StatusClockBar } from "@/components/StatusClockBar";
import { TopBar } from "@/components/TopBar";
import { useAnimationClock } from "@/hooks/useAnimationClock";
import { useArchiveQuakes } from "@/hooks/useArchiveQuakes";
import { useAudioUnlock } from "@/hooks/useAudioUnlock";
import { useCardModel } from "@/hooks/useCardModel";
import { useCinematicDirector } from "@/hooks/useCinematicDirector";
import { useDrillDemo, type SpokenState } from "@/hooks/useDrillDemo";
import { useEtaRecalc } from "@/hooks/useEtaRecalc";
import { useHomeMarker } from "@/hooks/useHomeMarker";
import { useHomeThreat } from "@/hooks/useHomeThreat";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { useLiveFeedStream } from "@/hooks/useLiveFeedStream";
import { useLiveQuakes } from "@/hooks/useLiveQuakes";
import { useMapLayers } from "@/hooks/useMapLayers";
import { useMapQuakes } from "@/hooks/useMapQuakes";
import { useNow } from "@/hooks/useNow";
import { useProxyDiscovery } from "@/hooks/useProxyDiscovery";
import { useRegionMapEngine } from "@/hooks/useRegionMapEngine";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useSettingsStore } from "@/hooks/useSettingsStore";
import { useSpokenAnnouncer } from "@/hooks/useSpokenAnnouncer";
import { useSpokenCountdown } from "@/hooks/useSpokenCountdown";
import { useStaticGeoData } from "@/hooks/useStaticGeoData";
import { useStatusPolling } from "@/hooks/useStatusPolling";
import { useTelemetry } from "@/hooks/useTelemetry";
import { sortLiveQuakes } from "@/lib/quakeStore";
import type { RegionMap } from "@/lib/regionMap";
import { CountdownPlayer } from "@/lib/spoken";
import type { Quake, StationTuple } from "@/lib/status";
import type { CinemaFocus } from "@/lib/uiTypes";
import "@/styles/index.css";

// ------------------------------------------------------------------ App
export default function App() {
  const nowMs = useNow();
  const { settings, setSettings, loaded, drafts } = useSettingsStore();
  const { capitals, regionCenters } = useStaticGeoData();

  const [error, setError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [pickingHome, setPickingHome] = useState(false);
  const [selectedQuakeId, setSelectedQuakeId] = useState<string | null>(null);
  const [quakeScope, setQuakeScope] = useState<"local" | "all">("all");
  const [minMagFilter, setMinMagFilter] = useState<number>(0);
  const [showLegend, setShowLegend] = useState(true);
  const [liveCardIdx, setLiveCardIdx] = useState(0);

  const [drill, setDrill] = useState<Quake | null>(null);
  const [drillPartner, setDrillPartner] = useState<Quake | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [spokenText, setSpokenText] = useState("");
  const [spokenGloss, setSpokenGloss] = useState("");

  // Cinematic mode state
  const [cinemaPausedUntil, setCinemaPausedUntil] = useState(0);

  // The countdown player is created once, lazily, and never re-created.
  const [player] = useState(() => new CountdownPlayer());
  const playerRef = useRef<CountdownPlayer>(player);

  const mapRef = useRef<RegionMap | null>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  const stationsRef = useRef<StationTuple[]>([]);
  const stationsRevRef = useRef(-1);
  const spokenRef = useRef<SpokenState>({ quake: "", announced: false, arrived: false, lastSec: -1 });
  const lastCinemaFocusRef = useRef<CinemaFocus | null>(null);
  const wasInActionRef = useRef(false);

  // --- settings, discovery and polling --------------------------------------
  const discovery = useProxyDiscovery({ setSettings, setDraftServer: drafts.setDraftServer, setError });
  const polling = useStatusPolling({
    loaded,
    server: settings.server,
    setError,
    setDiscoveryNote: discovery.setDiscoveryNote,
    runDiscovery: discovery.runDiscovery,
  });
  const stream = useLiveFeedStream({
    loaded,
    server: settings.server,
    showStations: settings.showStations,
    mapRef,
    stationsRef,
    stationsRevRef,
  });

  // --- map, quakes and the home threat --------------------------------------
  const live = useLiveQuakes({
    drill,
    drillPartner,
    liveFeed: stream.liveFeed,
    status: polling.status,
  });
  const threat = useHomeThreat({ drill, liveQuakes: live.liveQuakes, isDrill: live.isDrill, settings, clock });
  const mapEngine = useRegionMapEngine({
    capitals,
    mapEl,
    mapRef,
    stationsRef,
    pickingHome,
    showStations: settings.showStations,
    // The green detection area is the unconfirmed state: once a quake is
    // located (or an EEW is running for home), the quake visuals take over.
    clusters: !threat.homeEewGate && live.liveQuakes.length === 0 ? stream.liveFeed?.clusters : undefined,
    setSettings,
    setDraftLat: drafts.setDraftLat,
    setDraftLon: drafts.setDraftLon,
    setPickingHome,
    setSelectedQuakeId,
    setCinemaPausedUntil,
  });

  useAnimationClock({ activeCount: live.liveQuakes.length, setClock });
  const orderedLiveQuakes = sortLiveQuakes(live.liveQuakes);
  const primaryQuake = orderedLiveQuakes.length > 0 ? orderedLiveQuakes[liveCardIdx % orderedLiveQuakes.length] : null;
  useMapLayers({
    mapReady: mapEngine.mapReady,
    liveQuakes: live.liveQuakes,
    primaryQuake,
    regionCenters,
    clock,
    mapRef,
  });
  useHomeMarker({ mapReady: mapEngine.mapReady, loaded, settings, mapRef });
  useMapQuakes({
    mapReady: mapEngine.mapReady,
    liveQuakes: live.liveQuakes,
    drill,
    selectedQuakeId,
    homeLat: settings.homeLat,
    homeLon: settings.homeLon,
    mapRef,
  });

  // --- camera director, drill and audio -------------------------------------
  const cinema = useCinematicDirector({
    mapReady: mapEngine.mapReady,
    settings,
    pickingHome,
    showSettings,
    homeEewGate: threat.homeEewGate,
    homeQuake: threat.homeQuake,
    isDrill: live.isDrill,
    cinemaPausedUntil,
    clock,
    liveQuakes: live.liveQuakes,
    primaryQuake,
    clusters: stream.liveFeed?.clusters,
    mapRef,
    lastCinemaFocusRef,
    wasInActionRef,
  });
  const drillDemo = useDrillDemo({
    setDrill,
    setDrillPartner,
    isDrill: live.isDrill,
    countdown: threat.countdown,
    homeLat: settings.homeLat,
    homeLon: settings.homeLon,
    playerRef,
    spokenRef,
    lastCinemaFocusRef,
    setSpokenText,
    setSpokenGloss,
  });
  useSpokenAnnouncer({ playerRef, setSpokenText, setSpokenGloss });
  useSpokenCountdown({ threat, settings, playerRef, spokenRef });
  useAudioUnlock(playerRef);

  // --- derived view models ---------------------------------------------------
  const etaRecalcUntil = useEtaRecalc({ homeQuake: threat.homeQuake, countdown: threat.countdown });
  const archive = useArchiveQuakes({
    archived: polling.status?.archived,
    homeLat: settings.homeLat,
    homeLon: settings.homeLon,
    maxKm: settings.maxKm,
    minMagFilter,
    scope: quakeScope,
    nowMs,
  });
  const card = useCardModel({
    homeEewGate: threat.homeEewGate,
    homeQuake: threat.homeQuake,
    homeCountdown: threat.countdown,
    clock,
    liveQuakes: live.liveQuakes,
    liveCardIdx,
    clusters: stream.liveFeed?.clusters,
    isDrill: live.isDrill,
    homeLat: settings.homeLat,
    homeLon: settings.homeLon,
  });
  const telemetry = useTelemetry({
    error,
    status: polling.status,
    liveFeed: stream.liveFeed,
    lastStatusAt: polling.lastStatusAt,
    lastFeedAt: stream.lastFeedAt,
    nowMs,
    isDrill: live.isDrill,
    homeEewGate: threat.homeEewGate,
    liveQuakeCount: live.liveQuakes.length,
    cinematicMode: settings.cinematicMode,
    cinemaPausedUntil,
  });
  const form = useSettingsForm({ settings, setSettings, drafts, setShowSettings, setPickingHome, mapRef });

  // --- shortcuts -------------------------------------------------------------
  useKeyboardShortcuts({
    showSettings,
    setShowSettings,
    pickingHome,
    setPickingHome,
    isDrill: live.isDrill,
    stopDrill: drillDemo.stopDrill,
    toggleDrill: drillDemo.toggleDrillRef,
    setSettings,
    setShowLegend,
    mapRef,
    homeLat: settings.homeLat,
    homeLon: settings.homeLon,
  });

  const runner = () => discovery.runDiscovery(true, true);
  const linkOk =
    telemetry.isConnected && !telemetry.isStale && (polling.status !== null || !!stream.liveFeed?.connected);
  const linkOnline = telemetry.isConnected && (polling.status !== null || !!stream.liveFeed?.connected);

  const toggleCinema = () => {
    if (telemetry.isCinemaPaused) {
      setCinemaPausedUntil(0);
      lastCinemaFocusRef.current = null;
    } else {
      setSettings((prev) => ({ ...prev, cinematicMode: !prev.cinematicMode }));
    }
  };

  const toggleHomeQuake = () => (live.isDrill ? drillDemo.stopDrill() : drillDemo.startDrill());

  return (
    <div className="app">
      <TopBar
        dotStateClass={telemetry.dotStateClass}
        stationsLabel={telemetry.stationsLabel}
        detectorLabel={telemetry.detectorLabel}
        records={polling.status?.engine?.records ?? 0}
        linkOk={linkOk}
        linkOnline={linkOnline}
        showFindButton={!!error && !stream.liveFeed?.connected}
        server={settings.server}
        discovering={discovery.discovering}
        onDiscover={runner}
        cinematicMode={settings.cinematicMode}
        isCinemaPaused={telemetry.isCinemaPaused}
        onToggleCinema={toggleCinema}
        showStations={settings.showStations}
        onToggleStations={() => setSettings((prev) => ({ ...prev, showStations: !prev.showStations }))}
        isDrill={live.isDrill}
        onToggleDrill={toggleHomeQuake}
        sound={settings.sound}
        onToggleSound={() => setSettings((prev) => ({ ...prev, sound: !prev.sound }))}
        onOpenSettings={form.openSettings}
      />

      <main className="content">
        <div className="map-wrap">
          <div ref={mapEl} className="map-canvas" />

          <DrillBand isDrill={live.isDrill} />
          <DegradedBanner
            isDrill={live.isDrill}
            isDegraded={telemetry.isDegraded}
            isOffline={telemetry.isOffline}
            freshnessSec={telemetry.freshnessSec}
            discovering={discovery.discovering}
            onRetry={runner}
          />
          <ViewSwitcher
            mapReady={mapEngine.mapReady}
            onWorld={() => {
              setCinemaPausedUntil(Date.now() + 25_000);
              mapRef.current?.setViewWorld();
            }}
            onHome={() => {
              setCinemaPausedUntil(Date.now() + 25_000);
              mapRef.current?.recenterHome(settings.homeLat, settings.homeLon);
            }}
          />
          <PickBanner pickingHome={pickingHome} onCancel={() => setPickingHome(false)} />

          {card.cardTier && !pickingHome && (
            <AlertCard
              cardTier={card.cardTier}
              cardStateLabel={card.cardStateLabel}
              cardQuake={card.cardQuake}
              cardCountdown={card.cardCountdown}
              cardMmi={card.cardMmi}
              cardMmiStyle={card.cardMmiStyle}
              topCluster={card.topCluster}
              hasTopStrip={telemetry.hasTopStrip}
              homeEewGate={threat.homeEewGate}
              isDrill={live.isDrill}
              liveQuakeCount={live.liveQuakes.length}
              liveCardIdx={liveCardIdx}
              etaRecalculating={etaRecalcUntil > nowMs}
              nowMs={nowMs}
              spokenText={spokenText}
              spokenGloss={spokenGloss}
              sound={settings.sound}
              onNextCard={() => setLiveCardIdx((n) => (n + 1) % live.liveQuakes.length)}
              onToggleSound={() => setSettings((prev) => ({ ...prev, sound: !prev.sound }))}
              onStopDrill={drillDemo.stopDrill}
              onFocusCard={() => {
                setCinemaPausedUntil(0);
                if (!card.cardQuake) return;
                if (threat.homeEewGate) {
                  mapRef.current?.focus(card.cardQuake.lat, card.cardQuake.lon, settings.homeLat, settings.homeLon);
                } else {
                  mapRef.current?.focusAction(card.cardQuake.lat, card.cardQuake.lon, 280);
                }
              }}
              onFocusCluster={() => {
                setCinemaPausedUntil(0);
                if (!card.topCluster) return;
                mapRef.current?.focusAction(card.topCluster.lat, card.topCluster.lon, 90);
              }}
            />
          )}
          <MapNotes mapReady={mapEngine.mapReady} mapError={mapEngine.mapError} />
          <HoverCard
            hover={mapEngine.hover}
            stationHover={mapEngine.stationHover}
            belowStrip={telemetry.hasTopStrip}
            homeLat={settings.homeLat}
            homeLon={settings.homeLon}
          />
          <LegendDock open={showLegend} onToggle={() => setShowLegend((v) => !v)} />
          <StatusClockBar
            nowMs={nowMs}
            httpAgeSec={telemetry.httpAgeSec}
            error={error}
            isStale={telemetry.isStale}
            lastStatusAt={polling.lastStatusAt}
            freshnessSec={telemetry.freshnessSec}
            liveConnected={!!stream.liveFeed?.connected}
            cinematicMode={settings.cinematicMode}
            cinemaTargetLabel={cinema.cinemaTargetLabel}
          />
        </div>

        <Sidebar
          scope={quakeScope}
          onScopeChange={setQuakeScope}
          allCount={archive.archivedAll.length}
          localCount={archive.archivedLocal.length}
          minMagFilter={minMagFilter}
          onMinMagChange={setMinMagFilter}
          rows={archive.archivedRows}
          visibleCount={archive.archived.length}
          validCount={archive.archivedValid.length}
          isConnected={telemetry.isConnected}
          discoveryNote={discovery.discoveryNote}
          discovering={discovery.discovering}
          server={settings.server}
          maxKm={settings.maxKm}
          homeLat={settings.homeLat}
          homeLon={settings.homeLon}
          selectedQuakeId={selectedQuakeId}
          lastStatusAt={polling.lastStatusAt}
          onSelectQuake={(q, id) => {
            setSelectedQuakeId(id);
            setCinemaPausedUntil(Date.now() + 25_000);
            mapRef.current?.focusPoint(q.lat, q.lon, id);
          }}
          onDiscover={runner}
          onOpenSettings={form.openSettings}
          onStartDrill={drillDemo.startDrill}
          onResetFilters={() => {
            setQuakeScope("all");
            setMinMagFilter(0);
          }}
        />
      </main>

      {showSettings && (
        <SettingsModal
          settings={settings}
          setSettings={setSettings}
          drafts={drafts}
          error={error}
          httpAgeSec={telemetry.httpAgeSec}
          liveConnected={!!stream.liveFeed?.connected}
          discoveryNote={discovery.discoveryNote}
          discovering={discovery.discovering}
          onDiscover={() => discovery.runDiscovery(true, true)}
          onClose={form.closeSettings}
          onPickHome={form.pickHomeOnMap}
          onStartDrill={() => {
            setShowSettings(false);
            drillDemo.startDrill();
          }}
          onSubmit={form.applyDraftSettings}
        />
      )}
    </div>
  );
}

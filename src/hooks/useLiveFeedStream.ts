import { useEffect, useState, type RefObject } from "react";

import { fetchLiveFeed, type LiveFeed, type StationTuple } from "@/lib/status";
import type { RegionMap } from "@/lib/regionMap";

interface Args {
  loaded: boolean;
  server: string;
  showStations: boolean;
  mapRef: RefObject<RegionMap | null>;
  /** Station tuples are kept in refs: only the revision counter is polled. */
  stationsRef: RefObject<StationTuple[]>;
  stationsRevRef: RefObject<number>;
}

export interface LiveFeedStream {
  liveFeed: LiveFeed | null;
  lastFeedAt: number | null;
}

/** 400 ms polling of the GlobalQuake v15 native stream (stations + quakes + clusters). */
export function useLiveFeedStream({
  loaded,
  server,
  showStations,
  mapRef,
  stationsRef,
  stationsRevRef,
}: Args): LiveFeedStream {
  const [liveFeed, setLiveFeed] = useState<LiveFeed | null>(null);
  const [lastFeedAt, setLastFeedAt] = useState<number | null>(null);

  useEffect(() => {
    if (!loaded) return;
    let stop = false;
    let timerId: number | undefined;
    stationsRevRef.current = -1;

    const tick = async () => {
      try {
        const feed = await fetchLiveFeed(server, stationsRevRef.current);
        if (!stop) {
          if (feed.stations) {
            stationsRef.current = feed.stations;
            stationsRevRef.current = feed.stations_rev;
            mapRef.current?.setStations(stationsRef.current, showStations);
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
    // showStations is read through a ref-like closure on purpose: the loop must
    // not restart when the toggle changes; a dedicated effect applies it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, loaded]);

  return { liveFeed, lastFeedAt };
}

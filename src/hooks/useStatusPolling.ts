import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { fetchStatus, type Status } from "@/lib/status";
import type { DiscoveryRunner } from "@/hooks/useProxyDiscovery";

interface Args {
  loaded: boolean;
  server: string;
  setError: Dispatch<SetStateAction<string | null>>;
  setDiscoveryNote: Dispatch<SetStateAction<string | null>>;
  runDiscovery: DiscoveryRunner;
}

export interface StatusPolling {
  status: Status | null;
  lastStatusAt: number | null;
}

/**
 * 1 s polling of the HTTP status endpoint. After two consecutive failures it
 * tries LAN discovery once, so a moved gqproxy reconnects on its own.
 */
export function useStatusPolling({
  loaded,
  server,
  setError,
  setDiscoveryNote,
  runDiscovery,
}: Args): StatusPolling {
  const [status, setStatus] = useState<Status | null>(null);
  const [lastStatusAt, setLastStatusAt] = useState<number | null>(null);
  const triedAutoDiscoverRef = useRef(false);

  useEffect(() => {
    if (!loaded) return;
    let stop = false;
    let timerId: number | undefined;
    let fails = 0;

    const tick = async () => {
      try {
        const s = await fetchStatus(server);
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
  }, [server, loaded, runDiscovery, setDiscoveryNote, setError]);

  return { status, lastStatusAt };
}

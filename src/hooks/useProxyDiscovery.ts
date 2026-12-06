import { useCallback, useState, type Dispatch, type SetStateAction } from "react";

import { discoverProxy, type Settings } from "@/lib/status";

export type DiscoveryRunner = (applyIfFound?: boolean, manual?: boolean) => Promise<void>;

interface Args {
  setSettings: Dispatch<SetStateAction<Settings>>;
  setDraftServer: Dispatch<SetStateAction<string>>;
  setError: Dispatch<SetStateAction<string | null>>;
}

export interface ProxyDiscovery {
  discovering: boolean;
  discoveryNote: string | null;
  setDiscoveryNote: Dispatch<SetStateAction<string | null>>;
  runDiscovery: DiscoveryRunner;
}

/** LAN / localhost UDP discovery for the gqproxy instance. */
export function useProxyDiscovery({ setSettings, setDraftServer, setError }: Args): ProxyDiscovery {
  const [discovering, setDiscovering] = useState(false);
  const [discoveryNote, setDiscoveryNote] = useState<string | null>(null);

  const runDiscovery = useCallback<DiscoveryRunner>(
    async (applyIfFound = true, manual = true) => {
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
    },
    [setDraftServer, setError, setSettings],
  );

  return { discovering, discoveryNote, setDiscoveryNote, runDiscovery };
}

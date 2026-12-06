import { useEffect, type RefObject } from "react";

import type { CountdownPlayer } from "@/lib/spoken";

/** Browsers only allow audio after a gesture: unlock the player on first pointerdown. */
export function useAudioUnlock(playerRef: RefObject<CountdownPlayer | null>): void {
  useEffect(() => {
    const unlock = () => playerRef.current?.init().catch(() => undefined);
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, [playerRef]);
}

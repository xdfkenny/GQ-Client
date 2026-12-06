import { useEffect, type Dispatch, type SetStateAction } from "react";

interface Args {
  /** Number of live quakes: the 10 Hz animation clock only runs when > 0. */
  activeCount: number;
  setClock: Dispatch<SetStateAction<number>>;
}

/**
 * 10 Hz animation clock. It carries the wall-clock timestamp of the last tick
 * (not a frame counter) so consumers can treat it as "now" during render
 * without calling `Date.now()` themselves, which would be impure.
 */
export function useAnimationClock({ activeCount, setClock }: Args): void {
  useEffect(() => {
    if (activeCount === 0) return;
    const id = window.setInterval(() => setClock(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [activeCount, setClock]);
}

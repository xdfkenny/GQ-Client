import { useEffect, type Dispatch, type SetStateAction } from "react";

interface Args {
  /** Number of live quakes: the 10 Hz animation clock only runs when > 0. */
  activeCount: number;
  setClock: Dispatch<SetStateAction<number>>;
}

/** 10 Hz tick that drives expanding wavefronts. */
export function useAnimationClock({ activeCount, setClock }: Args): void {
  useEffect(() => {
    if (activeCount === 0) return;
    const id = window.setInterval(() => setClock((n) => n + 1), 100);
    return () => window.clearInterval(id);
  }, [activeCount, setClock]);
}

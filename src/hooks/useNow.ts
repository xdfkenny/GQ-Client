import { useEffect, useState } from "react";

/** 1 Hz wall clock used by the status bar and freshness checks. */
export function useNow(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  return nowMs;
}

/** Spanish (es-VE) formatting helpers shared by the top bar, sidebar and cards. */

export function formatQuakeTime(originMs: number): string {
  return new Date(originMs).toLocaleTimeString("es-VE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatClock24(ms: number): string {
  return new Date(ms).toLocaleTimeString("es-VE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function dayGroupLabel(originMs: number, nowMs: number): string {
  const d = new Date(originMs);
  const n = new Date(nowMs);
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOfDay(n) - startOfDay(d)) / 86_400_000);
  if (diffDays === 0) return "Hoy";
  if (diffDays === 1) return "Ayer";
  return d.toLocaleDateString("es-VE", { day: "2-digit", month: "2-digit" });
}

export function formatAgeEs(ageSec: number): string {
  if (!Number.isFinite(ageSec) || ageSec < 2) return "ahora";
  if (ageSec < 60) return `hace ${Math.floor(ageSec)} s`;
  const min = Math.floor(ageSec / 60);
  if (min < 60) return `hace ${min} min`;
  return `hace ${Math.floor(min / 60)} h`;
}

export function sourceMetaEs(src?: string): { tag: string; full: string; official: boolean } {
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

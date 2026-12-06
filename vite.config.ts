import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import http from "node:http";
// @ts-expect-error type error without @types/node package
import dgram from "node:dgram";
// @ts-expect-error local JS module without declaration file
import { getLiveFeedSnapshot } from "./tools/gq_wire.mjs";
const host = process.env.TAURI_DEV_HOST;

function normalizeServerHostPort(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("http://")) s = s.slice(7);
  else if (s.startsWith("https://")) s = s.slice(8);
  while (s.endsWith("/")) s = s.slice(0, -1);
  if (s.endsWith("/api/status")) {
    s = s.slice(0, -"/api/status".length);
    while (s.endsWith("/")) s = s.slice(0, -1);
  }
  if (!s) return "";
  const hasPort = s.startsWith("[") ? s.includes("]:") : s.includes(":");
  return hasPort ? s : `${s}:8720`;
}

function probeHttpStatus(
  hostPort: string,
  timeoutMs: number,
): Promise<{ ok: true; body: string } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { ok: true; body: string } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    const req = http.get(
      `http://${hostPort}/api/status`,
      { timeout: timeoutMs },
      (resp: {
        statusCode?: number;
        setEncoding: (enc: string) => void;
        on: (ev: string, fn: (chunk?: string) => void) => void;
      }) => {
        let data = "";
        resp.setEncoding("utf8");
        resp.on("data", (chunk?: string) => {
          if (chunk) data += chunk;
        });
        resp.on("end", () => {
          if ((resp.statusCode ?? 0) >= 200 && (resp.statusCode ?? 0) < 300) {
            finish({ ok: true, body: data });
          } else {
            finish({ ok: false, error: `HTTP ${resp.statusCode ?? 502}` });
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      finish({ ok: false, error: "Tiempo de espera agotado" });
    });
    req.on("error", (err: Error) => {
      finish({ ok: false, error: err.message || "Error de conexión" });
    });
  });
}

function udpDiscoverProxy(timeoutMs = 700): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const sock = dgram.createSocket("udp4");
    const finish = (ip: string | null) => {
      if (done) return;
      done = true;
      try {
        sock.close();
      } catch {
        // ignore close errors
      }
      resolve(ip);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    sock.on("error", () => {
      clearTimeout(timer);
      finish(null);
    });
    sock.on("message", (msg: Uint8Array, rinfo: { address: string }) => {
      const text = new TextDecoder().decode(msg).trim().toUpperCase();
      if (text.startsWith("GQPROXY")) {
        clearTimeout(timer);
        finish(rinfo.address);
      }
    });
    sock.bind(0, "0.0.0.0", () => {
      try {
        sock.setBroadcast(true);
        const targets = ["127.0.0.1", "192.168.100.255", "255.255.255.255"];
        for (const t of targets) {
          sock.send("VREMDISCOVER", 8730, t);
        }
      } catch {
        clearTimeout(timer);
        finish(null);
      }
    });
  });
}

function extractHostFromServer(raw: string): string {
  const norm = normalizeServerHostPort(raw);
  if (!norm) return "";
  if (norm.startsWith("[")) {
    const end = norm.indexOf("]");
    return end > 0 ? norm.slice(1, end) : norm;
  }
  const idx = norm.lastIndexOf(":");
  return idx > 0 ? norm.slice(0, idx) : norm;
}

function vremDevProxy(): Plugin {
  return {
    name: "vrem-dev-proxy",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlStr = req.url ?? "";
        if (urlStr.startsWith("/__proxy_status")) {
          const parsed = new URL(urlStr, "http://localhost");
          const norm = normalizeServerHostPort(parsed.searchParams.get("server") ?? "");
          if (!norm) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ error: "Dirección de proxy vacía" }));
            return;
          }
          const result = await probeHttpStatus(norm, 3500);
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          if (result.ok) {
            res.statusCode = 200;
            res.end(result.body);
          } else {
            res.statusCode = 502;
            res.end(JSON.stringify({ error: result.error }));
          }
          return;
        }

        if (urlStr.startsWith("/__discover_proxy")) {
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          const local = await probeHttpStatus("127.0.0.1:8720", 600);
          if (local.ok) {
            res.statusCode = 200;
            res.end(JSON.stringify({ found: "127.0.0.1:8720", reachable: true }));
            return;
          }
          const ip = await udpDiscoverProxy(700);
          if (ip) {
            const hostPort = `${ip}:8720`;
            const probe = await probeHttpStatus(hostPort, 1500);
            res.statusCode = 200;
            if (probe.ok) {
              res.end(JSON.stringify({ found: hostPort, reachable: true }));
            } else {
              res.end(
                JSON.stringify({
                  found: hostPort,
                  reachable: false,
                  note: `Proxy detectado en ${ip} (UDP 8730), pero HTTP :8720 rechazó la conexión (verifica http.host = 0.0.0.0 en config.json del servidor).`,
                }),
              );
            }
            return;
          }
          res.statusCode = 200;
          res.end(JSON.stringify({ found: null, reachable: false }));
          return;
        }

        if (urlStr.startsWith("/__live_feed")) {
          const parsed = new URL(urlStr, "http://localhost");
          const targetHost = extractHostFromServer(parsed.searchParams.get("server") ?? "");
          const sinceRev = Number(parsed.searchParams.get("sinceRev") ?? "-1");
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          if (!targetHost) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: "Dirección de proxy vacía" }));
            return;
          }
          const snap = getLiveFeedSnapshot(targetHost, 38000, Number.isFinite(sinceRev) ? sinceRev : -1);
          res.statusCode = 200;
          res.end(JSON.stringify(snap));
          return;
        }

        next();
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), vremDevProxy()],

  resolve: {
    alias: { "@": new URL("./src", import.meta.url).pathname },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));

# VREM EEW

Desktop earthquake early-warning client for Venezuela, built with **Tauri 2 + React 19 + TypeScript + Vite**.

The app is a _renderer_, not a detector. A GlobalQuake proxy (`gqproxy`) does the picking, association and
location; this client subscribes to that proxy, draws what it reports on a MapLibre map,
and turns the result into a spoken countdown to the S-wave arrival at the user's home coordinates. No client-side
detection runs here, and no Java is required on the desktop.

The interface is in Spanish. The spoken countdown uses the Chinese clip bank the original plugin shipped with
(`public/clips`, the Di Niu Wake Up recordings), with Spanish glosses displayed next to the sound.

## What it does

- **Live feed** from the proxy: stations, detections, active events, archive, engine and source health.
- **Map** (MapLibre GL, self-hosted vector tiles): administrative regions, country outlines, station markers
  coloured by shaking level, detection clusters, and P/S wavefront rings expanding from the epicentre.
- **Countdown overlay**: travel times from the precomputed P/S table, predicted intensity at home, and a
  second-by-second announcement that switches to digit-by-digit in the final ten seconds.
- **Intensity on the modified Mercalli scale** (I–X+). Internally the app keeps the 0–9 index produced by the
  attenuation model and translates it once, in `src/domain/mmi.ts`, so the whole UI speaks MMI while the physics
  stays untouched.
- **Drill mode**: a simulated event that exists only inside the client, never published to the proxy.
- **Settings**: proxy address with UDP auto-discovery, home coordinates (city presets), magnitude and distance
  filters, volume, long/short countdown, sound, cinematic mode, station visibility, default view.

## Architecture

```
proxy (gqproxy)                         client
  HTTP  :8720/api/status   ──────►  src/lib/status.ts   (types, settings, fetch)
  TCP   :?  GlobalQuake v15 ─────►  src-tauri/src/gq_stream.rs
  UDP   :8730 VREMDISCOVER  ─────►  src-tauri/src/lib.rs  (discover_proxy)
                                         │
                                    src/App.tsx  (state, polling, orchestration)
                                         │
        ┌────────────────────────────────┼────────────────────────────────┐
   src/lib/regionMap.ts            src/domain/*                   src/lib/spoken.ts
   MapLibre + PMTiles              shaking / mmi / countdown       WebAudio clip scheduler
```

Two interchangeable transports implement the same contract:

| Mode                    | Status                                    | Live feed                                                | Discovery                  | Settings storage                      |
| ----------------------- | ----------------------------------------- | -------------------------------------------------------- | -------------------------- | ------------------------------------- |
| Desktop (Tauri)         | `invoke("fetch_status")` → Rust `reqwest` | `invoke("get_live_feed")` → TCP stream in `gq_stream.rs` | `invoke("discover_proxy")` | `settings.json` in the app config dir |
| Browser (`npm run dev`) | `/__proxy_status`                         | `/__live_feed` → `tools/gq_wire.mjs`                     | `/__discover_proxy`        | `localStorage` key `vrem.settings.v1` |

The Vite dev server mounts those three endpoints as middleware (`vite.config.ts`), so `npm run dev` is a
complete development environment without compiling Rust. The wire format is GlobalQuake compat v15 (stream magic
`0xACED`, version 5, Java serialization) and both implementations must stay in sync.

## Requirements

- **Node.js 22** (verified on 22.12.0) and npm 10.
- **Rust stable** with the Tauri prerequisites for your platform — only needed for `npm run tauri dev` /
  `npm run tauri build`, not for the browser workflow.
- A reachable `gqproxy` instance. The default address is `192.168.100.40:8720`; the settings dialog can discover
  one over UDP or accept any `host:port`.

## Getting started

```bash
npm install

npm run dev          # browser dev server on http://localhost:1420 (port is strict)
npm run tauri dev    # desktop shell, expects the dev server above
npm run build        # type-check + production bundle into dist/
npm run tauri build  # native installer bundle
```

`npm run build` runs `tsc && vite build`, so a type error fails the build on purpose.

## Scripts

| Script         | Command              | Purpose                                                 |
| -------------- | -------------------- | ------------------------------------------------------- |
| `dev`          | `vite`               | Browser dev server with the proxy middleware            |
| `build`        | `tsc && vite build`  | Type-check, then bundle to `dist/`                      |
| `preview`      | `vite preview`       | Serve the built bundle                                  |
| `tauri`        | `tauri`              | Tauri CLI passthrough (`npm run tauri dev`, `build`, …) |
| `typecheck`    | `tsc --noEmit`       | Types only, no output                                   |
| `lint`         | `eslint .`           | Lint `src/` and the config files                        |
| `lint:fix`     | `eslint . --fix`     | Lint with autofix                                       |
| `format`       | `prettier --write .` | Format the source tree                                  |
| `format:check` | `prettier --check .` | Verify formatting in CI                                 |

### Tooling

ESLint runs on the flat config in `eslint.config.js` (typescript-eslint, react-hooks, react-refresh, with
`eslint-config-prettier` last so the two tools never fight). It is pinned to ESLint 9 because ESLint 10 requires
Node `^22.13` and this toolchain runs on 22.12. The React-Compiler rules that `eslint-plugin-react-hooks` ships
(`purity`, `refs`, `set-state-in-effect`, …) are reported as warnings, not errors: they flag genuine issues in
`src/App.tsx` that the component refactor is meant to remove, and blocking the build on them today would only
invite `eslint-disable` comments. `src-tauri/`, `dist/`, `public/` and the raw data dumps are ignored.

Prettier settings live in `.prettierrc.json` (120 columns, double quotes, LF line endings); `.prettierignore`
skips the generated assets, `package-lock.json` and the 1 MB `src/data/time.json`, so `npm run format` never
rewrites a machine-produced file.

## Project layout

```
src/
  App.tsx              app shell: feed polling, countdown state machine, panels, settings UI
  App.css              all styling (single stylesheet, dark seismic theme)
  main.tsx             React entry
  domain/              pure logic, no DOM: shaking model, MMI translation, travel times, utils
  lib/                 adapters: proxy/settings client, map renderer, audio scheduler, drills, geo math
  data/time.json       P/S travel-time table (distance → seconds), used by the countdown
public/
  clips/*.wav          spoken countdown and alert cues, played through WebAudio
  geo/regions.pmtiles  self-contained vector tiles: layer "a" regions, layer "c" country outlines
  geo/centers.json     one point inside each region, for per-region shaking estimates
src-tauri/             Rust backend: HTTP status, TCP stream decoder, UDP discovery, settings file
tools/                 data pipeline and the dev-mode wire client (see below)
```

## Map data pipeline

The map does not load raw GeoJSON. Tiles are built once and committed:

```bash
python -I tools/build_admin.py     # _downloads/geoboundaries/*.geojson -> data-src/{admin1,countries}.geojson
node tools/build_tiles.mjs         # data-src/* -> public/geo/regions.pmtiles (layers "a" and "c")
```

`build_admin.py` reads geoBoundaries `gbOpen` ADM1/ADM0 extracts and also writes `credits.json` (per-country
licence) and `centers.json`. `build_tiles.mjs` writes the PMTiles v3 archive itself and then re-reads every tile
through the official reader, so a broken header or directory fails the build rather than the map.

Regenerate tiles only when the boundary data changes; the archive is ~54 MB.

## Not in the repository

`.gitignore` excludes directories that are large or reproducible:

| Path                       | Why                                                         |
| -------------------------- | ----------------------------------------------------------- |
| `node_modules/`, `dist/`   | Generated                                                   |
| `src-tauri/target/`        | Rust build output, several GB                               |
| `data-src/`, `_downloads/` | Raw upstream dumps (~340 MB) that the pipeline derives from |

A fresh clone builds as-is because the derived `public/geo/regions.pmtiles` is tracked.

## Configuration

Settings are saved on change and restored at startup. Values are clamped/sanitised in `src/lib/status.ts`
before use, so a hand-edited settings file cannot push the app into an invalid state.

| Key                   | Default                  | Meaning                                                                                     |
| --------------------- | ------------------------ | ------------------------------------------------------------------------------------------- |
| `server`              | `192.168.100.40:8720`    | Proxy address; scheme, trailing slash and `/api/status` are stripped, port defaults to 8720 |
| `homeLat` / `homeLon` | `10.48304` / `-66.88477` | Home coordinates (Caracas) used for the countdown and shaking estimate                      |
| `minMag`              | `3.5`                    | Magnitude filter for the event list and map                                                 |
| `maxKm`               | `800`                    | Distance filter around home                                                                 |
| `volume`              | `1.0`                    | Playback volume                                                                             |
| `longCountdown`       | `true`                   | Full countdown from >10 s; otherwise only the final seconds are announced                   |
| `sound`               | `true`                   | Spoken audio on/off                                                                         |
| `cinematicMode`       | `true`                   | Auto-focus the map on an active event                                                       |
| `showStations`        | `true`                   | Draw station markers                                                                        |
| `defaultView`         | `world`                  | Initial camera: `world` or `home`                                                           |

## Status of the codebase

This is a working application that grew from a single-screen prototype: `src/App.tsx` (~2,000 lines) still holds
the feed polling, countdown state machine and every panel, and `src/App.css` is one 1,700-line stylesheet.
Splitting those, tightening the UI states and profiling the render path are known follow-up tasks.

There are no automated tests yet. The guardrails are `npm run typecheck`, `npm run lint` and `npm run build`.

## Attribution

Boundaries come from [geoBoundaries](https://www.geoboundaries.org/) (CC BY 4.0, CC BY 3.0 IGO, ODbL or public
domain depending on the country); per-country sources and licences are attributed in-app from
`public/geo/credits.json`. Map rendering uses MapLibre GL JS and the PMTiles reader. Spoken cues are the
Di Niu Wake Up clip bank. Seismic data is produced by the upstream GlobalQuake proxy, not by this client.

# GQ-Client (VREM EEW)

<p align="center">
  <a href="https://github.com/xdfkenny/GQ-Client/actions/workflows/ci.yml"><img src="https://github.com/xdfkenny/GQ-Client/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://v2.tauri.app/"><img src="https://img.shields.io/badge/Tauri-2-FFC131.svg" alt="Tauri 2" /></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-61DAFB.svg" alt="React 19" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-6.0-3178C6.svg" alt="TypeScript 6.0" /></a>
  <a href="https://www.rust-lang.org/"><img src="https://img.shields.io/badge/Rust-stable-dea584.svg" alt="Rust" /></a>
</p>

> Desktop earthquake early-warning (EEW) client for Venezuela, built with Tauri 2, React 19, TypeScript, and MapLibre GL.

**GQ-Client** is a _renderer_, not a detector. A GlobalQuake proxy (`gqproxy`) handles picking, association, and location; this client subscribes to that proxy, plots live stations and expanding P/S wavefronts on a self-hosted vector map, and turns detections into a spoken countdown to S-wave arrival at your home coordinates. No client-side detection runs here, and no Java runtime is required on the desktop.

---

## Features

- **Live seismic feed** — subscribes to stations, detections, active events, archive, engine state, and source health from `gqproxy`.
- **Self-hosted vector map** — MapLibre GL backed by a committed PMTiles v3 archive (`public/geo/regions.pmtiles`) with administrative regions, country outlines, shaking-colored station markers, detection clusters, and expanding P/S wavefront rings.
- **Spoken S-wave countdown** — computes travel times from a precomputed P/S table (`src/data/time.json`), predicts shaking at home, and plays a WebAudio countdown (generated CC0 Chinese voice clips with Spanish glosses) switching to digit-by-digit in the final ten seconds.
- **Modified Mercalli Intensity (MMI I–X+)** — keeps the attenuation model's internal 0–9 shindo index untouched and translates once at the display boundary in `src/domain/mmi.ts`, so the UI speaks Venezuelan MMI while the physics stay clean.
- **Local drill mode** — triggers a simulated earthquake inside the client without publishing anything to the proxy.
- **Zero-Java desktop & browser dev parity** — runs natively in Tauri 2 or directly in the browser via Vite proxy middleware (`vite.config.ts`), with UDP auto-discovery (`:8730 VREMDISCOVER`), home city presets, magnitude/distance filters, and cinematic camera mode.

---

## Architecture

```mermaid
graph LR
  subgraph Proxy ["gqproxy"]
    HTTP["HTTP :8720 /api/status"]
    TCP["TCP GlobalQuake v15"]
    UDP["UDP :8730 VREMDISCOVER"]
  end
  subgraph Client ["GQ-Client"]
    TAURI["Rust Tauri backend / Vite dev middleware"]
    APP["src/App.tsx + hooks"]
    MAP["src/lib/regionMap.ts · MapLibre + PMTiles"]
    DOM["src/domain/* · shaking / MMI / countdown"]
    AUDIO["src/lib/spoken.ts · WebAudio scheduler"]
  end

  HTTP --> TAURI
  TCP --> TAURI
  UDP --> TAURI
  TAURI --> APP
  APP --> MAP
  APP --> DOM
  APP --> AUDIO
```

Two interchangeable transports implement the same contract (GlobalQuake compat v15, Java serialization stream magic `0xACED`, version 5):

| Mode                    | Status                                    | Live feed                                                | Discovery                  | Settings storage                    |
| ----------------------- | ----------------------------------------- | -------------------------------------------------------- | -------------------------- | ----------------------------------- |
| Desktop (Tauri)         | `invoke("fetch_status")` → Rust `reqwest` | `invoke("get_live_feed")` → `src-tauri/src/gq_stream.rs` | `invoke("discover_proxy")` | `settings.json` in app config dir   |
| Browser (`npm run dev`) | `/__proxy_status`                         | `/__live_feed` → `tools/gq_wire.mjs`                     | `/__discover_proxy`        | `localStorage` (`vrem.settings.v1`) |

---

## Repository layout

```text
src/
  App.tsx                 application shell and view orchestration
  components/             AlertCard, HoverCard, LegendDock, MapOverlays, SettingsModal, Sidebar, TopBar
  domain/                 pure logic (no DOM): shaking model, MMI translation, P/S countdown, hex grid
  hooks/                  feed streaming, polling, countdown announcer, cinematic director, settings store
  lib/                    proxy client, MapLibre renderer, WebAudio scheduler, drill generator, geo math
  styles/                 modular dark-theme stylesheets
  data/time.json          precomputed P/S travel-time table (distance -> seconds)
public/
  clips/*.wav             generated spoken countdown and alert cues (Piper, CC0 voice)
  geo/regions.pmtiles     self-contained PMTiles v3 vector tiles (~54 MB; layers "a" and "c")
  geo/centers.json        region centroids for per-region shaking estimates
src-tauri/                Rust backend: HTTP status, TCP wire decoder, UDP discovery, settings persistence
tests/                    Node native unit tests for spoken countdown, MMI translation, and geo math
tools/                    boundary/tile pipeline, clip generator, and dev wire client
```

---

## Getting started

### Prerequisites

| Tool          | Version               | Used for                                                           |
| ------------- | --------------------- | ------------------------------------------------------------------ |
| Node.js       | 22+                   | frontend, Vite dev middleware, unit tests                          |
| npm           | 10+                   | package management                                                 |
| Rust (stable) | optional              | Tauri desktop builds (`npm run tauri dev` / `build`)               |
| `gqproxy`     | reachable on LAN/host | live seismic feed (default `192.168.100.40:8720` or UDP discovery) |

### Run locally

```bash
git clone https://github.com/xdfkenny/GQ-Client.git && cd GQ-Client
npm install

npm run dev          # browser dev server on http://localhost:1420 (no Rust needed)
npm run tauri dev    # native desktop shell
npm run build        # type-check + production bundle into dist/
npm run tauri build  # native installer bundle
```

> [!TIP]
> A fresh clone builds out of the box because the derived `public/geo/regions.pmtiles` archive is tracked. Regenerate tiles only when boundary data changes (`python -I tools/build_admin.py && node tools/build_tiles.mjs`).

---

## Configuration

Settings are clamped and sanitized in `src/lib/status.ts` before use so hand-edited files cannot put the app in an invalid state.

| Key                            | Default                  | Meaning                                                                    |
| ------------------------------ | ------------------------ | -------------------------------------------------------------------------- |
| `server`                       | `192.168.100.40:8720`    | Proxy address (scheme and `/api/status` stripped; port defaults to `8720`) |
| `homeLat` / `homeLon`          | `10.48304` / `-66.88477` | Home coordinates (Caracas) for countdown and shaking estimate              |
| `minMag` / `maxKm`             | `3.5` / `800`            | Magnitude and distance filters for the event list and map                  |
| `volume` / `sound`             | `1.0` / `true`           | Playback volume and spoken audio toggle                                    |
| `longCountdown`                | `true`                   | Full spoken countdown above 10 s; otherwise final 10 seconds only          |
| `cinematicMode`                | `true`                   | Auto-focus the map on active events                                        |
| `showStations` / `defaultView` | `true` / `world`         | Station marker toggle and initial camera (`world` or `home`)               |

---

## Development

Order: `typecheck → lint → format:check → test → build`.

| Area               | Command                                          |
| ------------------ | ------------------------------------------------ |
| Type check         | `npm run typecheck`                              |
| Lint               | `npm run lint` (autofix: `npm run lint:fix`)     |
| Formatting         | `npm run format:check` (write: `npm run format`) |
| Unit tests         | `npm test` (`node --test tests/*.test.ts`)       |
| Production build   | `npm run build` (`tsc && vite build`)            |
| Rust backend check | `cd src-tauri && cargo check`                    |

---

## Spoken clip bank

`public/clips/` contains 35 short cues (digits, tens, teens, hundreds, `秒`, `地震到达`, `警报`) plus a synthesized 880 Hz tick. They are generated from scratch with [Piper](https://github.com/OHF-Voice/piper1-gpl) and the `zh_CN-chaowen-medium` voice, whose dataset is CC0; they are not copied from another application.

To regenerate them (Python 3.10-3.12 recommended):

```bash
pip install "piper-tts[zh]>=1.5" numpy
python tools/generate_clips.py
```

The voice model (~63 MB) is downloaded on first run into `.cache/piper/` (gitignored). The script trims silence, applies 8 ms edge fades, normalises to -1 dBFS, and writes 22.05 kHz mono 16-bit WAV files.

---

## Attribution

Administrative boundaries come from [geoBoundaries](https://www.geoboundaries.org/) (per-country licenses attributed in-app via `public/geo/credits.json`). Map rendering uses MapLibre GL JS and PMTiles. Spoken cues are generated with Piper using the Chaowen medium voice (CC0 dataset), see [NOTICE.md](NOTICE.md). Code is released under the [MIT License](LICENSE). Seismic detections originate from the upstream GlobalQuake proxy.

---

<p align="center">
  <sub>GQ-Client · Zero-Java desktop earthquake early-warning renderer for Venezuela.</sub>
</p>

# Third-party notices

GQ-Client (VREM EEW) is an independent desktop renderer for a GlobalQuake-compatible
proxy. It is not affiliated with the GlobalQuake project.

- **GlobalQuake** — seismic protocol and detection server, MIT License,
  Copyright (c) 2023 xspanger3770, https://github.com/xspanger3770/GlobalQuake.
- **MapLibre GL JS** — BSD-3-Clause, https://github.com/maplibre/maplibre-gl-js.
- **PMTiles** — BSD-3-Clause, https://github.com/protomaps/PMTiles.
- **React** — MIT License, https://github.com/facebook/react.
- **Tauri** — MIT / Apache-2.0, https://github.com/tauri-apps/tauri.
- **Map boundaries** — geoBoundaries (https://www.geoboundaries.org/). Per-country
  source and licence attribution is shipped in `public/geo/credits.json` and shown
  in the map attribution control.
- **P/S travel-time table** (`src/data/time.json`) — derived from GlobalQuake's
  travel-time tables (MIT).
- **Spoken countdown clips** (`public/clips/*.wav`) — generated for this project
  with Piper (https://github.com/OHF-Voice/piper1-gpl) using the
  `zh_CN-chaowen-medium` voice; its dataset is CC0 (OHF-Voice/voice-datasets).
  The generator is `tools/generate_clips.py`. The tick `ding.wav` is synthesized
  from an 880 Hz sine wave. No third-party application's audio recordings are
  included.

Dependency licences also appear in `package-lock.json` and `src-tauri/Cargo.lock`.

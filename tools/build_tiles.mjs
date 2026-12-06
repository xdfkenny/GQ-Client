// Build public/geo/regions.pmtiles: the admin regions (states/provinces) and
// the country outlines as vector tiles, so the map draws a few small tiles
// instead of parsing a 200 MB GeoJSON.
//
//     node tools/build_tiles.mjs [maxZoom]
//
// Input : data-src/admin1.geojson, data-src/countries.geojson (tools/build_admin.py)
// Output: public/geo/regions.pmtiles  with layers "a" (regions: id, iso, name)
//                                            and "c" (country outline: iso)
//
// The PMTiles v3 archive is written here (the JS library only reads), and the
// script then re-opens the file with the official reader and compares every
// single tile with what was written, so a wrong header, directory or tile
// order fails the build instead of the map.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "fflate";
import geojsonvt from "geojson-vt";
import { fromGeojsonVt } from "vt-pbf";
import { PMTiles, Protocol } from "pmtiles";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "data-src");
const OUT = path.join(ROOT, "public", "geo", "regions.pmtiles");
const MAX_ZOOM = Number(process.argv[2] ?? 9);
const HEADER_LEN = 127;
// header + a leaf directory must stay under 16384 bytes (spec section 4)
const LEAF_LIMIT = 16000;

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(SRC, f), "utf8"));

// ---------------------------------------------------------------- tiles
function buildLayer(geojson, name) {
  const index = new geojsonvt(geojson, {
    maxZoom: MAX_ZOOM,
    indexMaxZoom: MAX_ZOOM,
    extent: 4096,
    buffer: 64,
    tolerance: 2,
    promoteId: "id",
  });
  const tiles = [];
  for (let z = 0; z <= MAX_ZOOM; z++) {
    const n = 1 << z;
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) {
        const t = index.getTile(z, x, y);
        if (t && t.features.length) tiles.push({ z, x, y, tile: t });
      }
    }
  }
  return { name, tiles };
}

// Hilbert tile id, as in the PMTiles spec: (4^z - 1) / 3 + position on the curve.
function rotate(n, xy, rx, ry) {
  if (ry === 0) {
    if (rx === 1) {
      xy[0] = n - 1 - xy[0];
      xy[1] = n - 1 - xy[1];
    }
    [xy[0], xy[1]] = [xy[1], xy[0]];
  }
}
function onHilbert(z, x, y) {
  const n = 2 ** z;
  const xy = [x, y];
  let d = 0;
  for (let s = n / 2; s >= 1; s /= 2) {
    const rx = (xy[0] & s) > 0 ? 1 : 0;
    const ry = (xy[1] & s) > 0 ? 1 : 0;
    d += s * s * ((rx * 3) ^ ry);
    rotate(n, xy, rx, ry);
  }
  return d;
}
const tileId = (z, x, y) => (4 ** z - 1) / 3 + onHilbert(z, x, y);

// ---------------------------------------------------------------- encoding
function varint(n) {
  const out = [];
  while (n >= 128) {
    out.push((n % 128) + 128);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
}

/** One directory: count, tile-id deltas, run lengths, lengths, offsets (spec 4.2). */
function encodeDirectory(entries) {
  const ids = [];
  let last = 0;
  for (const e of entries) {
    ids.push(...varint(e.tileId - last));
    last = e.tileId;
  }
  const runs = [];
  const lens = [];
  const offs = [];
  let next = 0;
  entries.forEach((e, i) => {
    runs.push(...varint(e.runLength));
    lens.push(...varint(e.length));
    if (i > 0 && e.offset === next) offs.push(0);
    else offs.push(...varint(e.offset + 1));
    next = e.offset + e.length;
  });
  return Uint8Array.from([...varint(entries.length), ...ids, ...runs, ...lens, ...offs]);
}

function u64(buf, off, v) {
  buf.writeBigUInt64LE(BigInt(v), off);
}
function i32(buf, off, v) {
  buf.writeInt32LE(Math.round(v * 1e7), off);
}

async function main() {
  const t0 = Date.now();
  const credits = readJson("credits.json");
  const layers = [buildLayer(readJson("admin1.geojson"), "a"), buildLayer(readJson("countries.geojson"), "c")];
  for (const l of layers) console.log(`${l.name}: ${l.tiles.length} tiles`);

  // group the per-zoom tile objects by z/x/y, then encode each tile once
  const byKey = new Map();
  for (const l of layers) {
    for (const t of l.tiles) {
      const k = `${t.z}/${t.x}/${t.y}`;
      if (!byKey.has(k)) byKey.set(k, { z: t.z, x: t.x, y: t.y, parts: {} });
      byKey.get(k).parts[l.name] = t.tile;
    }
  }
  const encoded = [];
  for (const { z, x, y, parts } of byKey.values()) {
    // vector tile spec v2: without it MapLibre warns about possible rendering errors
    const raw = fromGeojsonVt(parts, { version: 2, extent: 4096 });
    const data = gzipSync(raw, { level: 6 });
    encoded.push({ id: tileId(z, x, y), z, x, y, data, raw });
  }
  encoded.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // --- tile data section (contiguous, in tile-id order)
  const chunks = [];
  let tileOffset = 0;
  const tileEntries = [];
  for (const t of encoded) {
    tileEntries.push({ tileId: t.id, offset: tileOffset, length: t.data.length, runLength: 1 });
    chunks.push(t.data);
    tileOffset += t.data.length;
  }
  const tileData = Buffer.concat(chunks);

  // --- leaf directories, cut so each one stays under the 16384-byte limit
  const leaves = [];
  let current = [];
  let currentSize = 0;
  for (const e of tileEntries) {
    if (current.length && currentSize + 10 > LEAF_LIMIT) {
      leaves.push(current);
      current = [];
      currentSize = 0;
    }
    current.push(e);
    currentSize += 10; // upper bound of one encoded entry
  }
  if (current.length) leaves.push(current);

  const leafChunks = [];
  const rootEntries = [];
  let leafOffset = 0;
  for (const entries of leaves) {
    const bytes = encodeDirectory(entries);
    if (HEADER_LEN + bytes.length > 16384) throw new Error("leaf directory too large");
    // v3: leaves are concatenated as they are, no length prefix (that was v2);
    // the root entry already carries the offset and the size of each leaf.
    rootEntries.push({ tileId: entries[0].tileId, offset: leafOffset, length: bytes.length, runLength: 0 });
    leafChunks.push(Buffer.from(bytes));
    leafOffset += bytes.length;
  }
  const leafData = Buffer.concat(leafChunks);
  const rootBytes = encodeDirectory(rootEntries);
  if (HEADER_LEN + rootBytes.length > 16384) throw new Error("root directory too large");

  const bounds = [-180, -90, 180, 90];
  const metadata = Buffer.from(
    JSON.stringify({
      name: "geoBoundaries admin-1 + country outlines",
      attribution:
        "Boundaries: geoBoundaries (gbOpen). Licences vary by country " +
        "(CC BY 4.0, CC BY 3.0 IGO, ODbL, Public Domain); see credits.json",
      type: "baselayer",
      version: "1.0.0",
      minzoom: 0,
      maxzoom: MAX_ZOOM,
      bounds,
      center: [3, 10.483, -66.885],
      vector_layers: [
        { id: "a", fields: { id: "string", iso: "string", name: "string" } },
        { id: "c", fields: { iso: "string" } },
      ],
      countries: Object.keys(credits).length,
    }),
    "utf8",
  );

  const rootOffset = HEADER_LEN;
  const metaOffset = rootOffset + rootBytes.length;
  const leafSectionOffset = metaOffset + metadata.length;
  const tileDataSectionOffset = leafSectionOffset + leafData.length;

  const header = Buffer.alloc(HEADER_LEN);
  header.write("PMTiles", 0, "ascii");
  header.writeUInt8(3, 7);
  u64(header, 8, rootOffset);
  u64(header, 16, rootBytes.length);
  u64(header, 24, metaOffset);
  u64(header, 32, metadata.length);
  u64(header, 40, leafSectionOffset);
  u64(header, 48, leafData.length);
  u64(header, 56, tileDataSectionOffset);
  u64(header, 64, tileData.length);
  u64(header, 72, tileEntries.length); // addressed tiles
  u64(header, 80, tileEntries.length); // tile entries
  u64(header, 88, tileEntries.length); // tile contents
  header.writeUInt8(1, 96); // clustered
  header.writeUInt8(1, 97); // internal compression: none
  header.writeUInt8(2, 98); // tile compression: gzip
  header.writeUInt8(1, 99); // tile type: MVT
  header.writeUInt8(0, 100); // min zoom
  header.writeUInt8(MAX_ZOOM, 101); // max zoom
  i32(header, 102, bounds[0]);
  i32(header, 106, bounds[1]);
  i32(header, 110, bounds[2]);
  i32(header, 114, bounds[3]);
  header.writeUInt8(3, 118);
  i32(header, 119, -66.885);
  i32(header, 123, 10.483);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, Buffer.concat([header, Buffer.from(rootBytes), metadata, leafData, tileData]));
  const size = fs.statSync(OUT).size;
  console.log(
    `wrote ${path.relative(ROOT, OUT)}: ${(size / 1e6).toFixed(1)} MB, ${tileEntries.length} tiles, ${leaves.length} leaves, zoom 0-${MAX_ZOOM}`,
  );

  // ------------------------------------------------------------ verification
  // Read the file back with the official reader and compare every tile.
  const file = fs.readFileSync(OUT);
  const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  const pm = new PMTiles({
    getKey: () => "regions.pmtiles",
    getBytes: async (offset, length) => ({ data: bytes.slice(offset, offset + length) }),
  });
  const h = await pm.getHeader();
  const must = (cond, what) => {
    if (!cond) throw new Error(`header check failed: ${what}`);
  };
  const count = tileEntries.length;
  must(h.specVersion === 3, "specVersion");
  must(h.maxZoom === MAX_ZOOM && h.minZoom === 0, "zoom range");
  must(h.tileType === 1, "tileType");
  must(h.clustered === true, "clustered");
  must(h.tileCompression === 2, "tileCompression");
  must(h.numAddressedTiles === count, `numAddressedTiles ${h.numAddressedTiles} != ${count}`);
  must(h.numTileEntries === count, `numTileEntries ${h.numTileEntries} != ${count}`);
  must(h.numTileContents === count, `numTileContents ${h.numTileContents} != ${count}`);
  const boundsRead = [h.minLon, h.minLat, h.maxLon, h.maxLat];
  must(JSON.stringify(boundsRead) === JSON.stringify([-180, -90, 180, 90]), "bounds " + JSON.stringify(boundsRead));
  must(h.tileDataLength === tileData.length && h.leafDirectoryLength === leafData.length, "section lengths");

  let checked = 0;
  let failed = 0;
  for (const t of encoded) {
    const got = await pm.getZxy(t.z, t.x, t.y);
    // the reader hands back the decompressed tile, so compare with the raw MVT
    if (!got || !Buffer.from(got.data).equals(Buffer.from(t.raw))) failed++;
    checked++;
  }
  must(failed === 0, `${failed} of ${checked} tiles read back different`);
  console.log(`official reader: ${checked} tiles verified byte-for-byte`);

  // metadata and overzoom: a tile past maxZoom must resolve to its parent's data
  const meta = await pm.getMetadata();
  must(meta.vector_layers.length === 2, "vector_layers");
  // past maxZoom there is no tile stored; MapLibre then draws from the parent
  // tile it already has (overzoom), so the reader must simply report "none"
  const deepZ = MAX_ZOOM + 3;
  let pastMax = 0;
  for (let i = 0; i < 64; i++) {
    if (await pm.getZxyAttempt(deepZ, (i * 7) % (1 << deepZ), 0)) pastMax++;
  }
  must(pastMax === 0, `${pastMax} tiles exist past maxZoom`);
  const sample = encoded.filter((e) => e.z === MAX_ZOOM).at(-1);
  const inside = await pm.getZxyAttempt(MAX_ZOOM, sample.x, sample.y);
  must(inside && Buffer.from(inside.data).equals(Buffer.from(sample.raw)), "sample tile at maxZoom");
  console.log(`zoom ${MAX_ZOOM} sample tile ${sample.x}/${sample.y}: present`);

  // the protocol MapLibre will use, with the archive registered as this version requires
  const protocol = new Protocol();
  protocol.add(pm);
  const viaProtocol = await protocol.tilev4({ url: "pmtiles://regions.pmtiles/0/0/0" }, new AbortController());
  const direct = await pm.getZxy(0, 0, 0);
  must(
    viaProtocol && direct && Buffer.from(viaProtocol.data).equals(Buffer.from(direct.data)),
    "protocol tile equals direct read",
  );
  console.log("official protocol: tile 0/0/0 through Protocol.tilev4 OK");

  const perZoom = {};
  for (const t of encoded) perZoom[t.z] = (perZoom[t.z] ?? 0) + t.data.length;
  console.log(
    "MB by zoom:",
    Object.entries(perZoom)
      .map(([z, b]) => `z${z}=${(b / 1e6).toFixed(1)}`)
      .join(" "),
  );
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

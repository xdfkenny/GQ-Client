// Minimal GlobalQuake 1.1.2 (compat v15) TCP native stream client for Node/Vite dev mode.
// Mirrors src-tauri/src/gq_stream.rs so browser dev and Tauri desktop share the exact live feed schema.
import net from "node:net";

const STREAM_MAGIC = 0xaced;
const STREAM_VERSION = 5;

const TC_NULL = 0x70;
const TC_REFERENCE = 0x71;
const TC_CLASSDESC = 0x72;
const TC_OBJECT = 0x73;
const TC_STRING = 0x74;
const TC_ARRAY = 0x75;
const TC_CLASS = 0x76;
const TC_BLOCKDATA = 0x77;
const TC_ENDBLOCKDATA = 0x78;
const TC_RESET = 0x79;
const TC_BLOCKDATALONG = 0x7a;
const TC_EXCEPTION = 0x7b;
const TC_LONGSTRING = 0x7c;
const TC_PROXYCLASSDESC = 0x7d;
const TC_ENUM = 0x7e;

const SC_WRITE_METHOD = 0x01;
const SC_SERIALIZABLE = 0x02;
const SC_EXTERNALIZABLE = 0x04;
const BASE_HANDLE = 0x7e0000;

const PRIM_CODES = new Set(["Z", "B", "C", "S", "I", "J", "F", "D"]);
const PRIM_SIZE = { Z: 1, B: 1, C: 2, S: 2, I: 4, F: 4, J: 8, D: 8 };

class JavaWriter {
  constructor() {
    this.chunks = [Buffer.from([0xac, 0xed, 0x00, 0x05])];
    this.handles = new Map();
    this.strings = new Map();
    this.nextHandle = BASE_HANDLE;
  }

  alloc() {
    return this.nextHandle++;
  }

  takeBytes() {
    const out = Buffer.concat(this.chunks);
    this.chunks = [];
    return out;
  }

  u8(v) {
    this.chunks.push(Buffer.from([v & 0xff]));
  }

  u16(v) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16BE(v, 0);
    this.chunks.push(b);
  }

  u32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32BE(v >>> 0, 0);
    this.chunks.push(b);
  }

  i32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32BE(v, 0);
    this.chunks.push(b);
  }

  i64Zero() {
    this.chunks.push(Buffer.alloc(8));
  }

  i64Big(val) {
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64BE(BigInt.asIntN(64, val), 0);
    this.chunks.push(b);
  }

  utf(s) {
    const b = Buffer.from(s, "utf8");
    this.u16(b.length);
    this.chunks.push(b);
  }

  writeString(s) {
    const h = this.strings.get(s);
    if (h !== undefined) {
      this.u8(TC_REFERENCE);
      this.u32(h);
      return;
    }
    this.strings.set(s, this.alloc());
    this.u8(TC_STRING);
    this.utf(s);
  }

  classDesc(name, fields) {
    this.classDescWithSuid(name, 0n, fields);
  }

  classDescWithSuid(name, suid, fields) {
    const h = this.handles.get(name);
    if (h !== undefined) {
      this.u8(TC_REFERENCE);
      this.u32(h);
      return;
    }
    this.handles.set(name, this.alloc());
    this.u8(TC_CLASSDESC);
    this.utf(name);
    this.i64Big(suid);
    this.u8(SC_SERIALIZABLE);
    this.u16(fields.length);
    for (const [code, fname, ftype] of fields) {
      this.u8(code.charCodeAt(0));
      this.utf(fname);
      if (ftype) this.writeString(ftype);
    }
    this.u8(TC_ENDBLOCKDATA);
    this.u8(TC_NULL);
  }

  writeUuid(uuidStr) {
    const hex = String(uuidStr || "").replace(/-/g, "");
    if (!/^[0-9a-fA-F]{32}$/.test(hex)) return false;
    const msb = BigInt(`0x${hex.slice(0, 16)}`);
    const lsb = BigInt(`0x${hex.slice(16, 32)}`);
    this.u8(TC_OBJECT);
    this.classDescWithSuid("java.util.UUID", -4856846361193249489n, [
      ["J", "leastSigBits", null],
      ["J", "mostSigBits", null],
    ]);
    this.alloc();
    this.i64Big(lsb);
    this.i64Big(msb);
    return true;
  }

  writeEarthquakeRequest(uuidStr) {
    if (
      !/^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/.test(String(uuidStr || ""))
    ) {
      return false;
    }
    this.u8(TC_OBJECT);
    this.classDesc("net.globalquake.api.packets.earthquake.EarthquakeRequestPacket", [
      ["L", "uuid", "Ljava/util/UUID;"],
    ]);
    this.alloc();
    return this.writeUuid(uuidStr);
  }

  writeEmptyPacket(className) {
    this.u8(TC_OBJECT);
    this.classDesc(className, []);
    this.alloc();
  }

  writeHandshake(compatVersion) {
    this.u8(TC_OBJECT);
    this.classDesc("net.globalquake.api.packets.system.HandshakePacket", [
      ["I", "compatVersion", null],
      ["L", "clientConfig", "Lnet/globalquake/api/data/system/ServerClientConfig;"],
    ]);
    this.alloc();
    this.i32(compatVersion);

    this.u8(TC_OBJECT);
    this.classDesc("net.globalquake.api.data.system.ServerClientConfig", [
      ["Z", "earthquakeData", null],
      ["Z", "stationData", null],
    ]);
    this.alloc();
    this.u8(1);
    this.u8(1);
  }
}

class TruncatedError extends Error {}

class JavaReader {
  constructor() {
    this.buf = Buffer.alloc(0);
    this.pos = 0;
    this.handles = [];
    this.hasHeader = false;
  }

  push(chunk) {
    this.buf = this.pos === 0 && this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk]);
  }

  compact() {
    if (this.pos > 32768) {
      this.buf = this.buf.subarray(this.pos);
      this.pos = 0;
    }
  }

  take(n) {
    if (this.pos + n > this.buf.length) throw new TruncatedError();
    const s = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return s;
  }

  u8() {
    return this.take(1)[0];
  }

  u16() {
    return this.take(2).readUInt16BE(0);
  }

  i32() {
    return this.take(4).readInt32BE(0);
  }

  i64Big() {
    return this.take(8).readBigInt64BE(0);
  }

  i64Num() {
    return Number(this.i64Big());
  }

  f32() {
    return this.take(4).readFloatBE(0);
  }

  f64() {
    return this.take(8).readDoubleBE(0);
  }

  utf() {
    const n = this.u16();
    return this.take(n).toString("utf8");
  }

  longUtf() {
    const n = this.i64Num();
    if (n < 0 || n > 1 << 28) throw new Error("string too long");
    return this.take(n).toString("utf8");
  }

  allocHandle() {
    this.handles.push(null);
    return this.handles.length - 1;
  }

  getRef() {
    const raw = this.i32() >>> 0;
    const idx = raw - BASE_HANDLE;
    if (idx < 0 || idx >= this.handles.length) {
      throw new Error(`bad handle 0x${raw.toString(16)}`);
    }
    return this.handles[idx];
  }

  prim(code) {
    switch (code) {
      case "Z":
        return this.u8() !== 0;
      case "B":
        return this.take(1).readInt8(0);
      case "S":
        return this.take(2).readInt16BE(0);
      case "C":
        return String.fromCharCode(this.u16());
      case "I":
        return this.i32();
      case "J":
        return this.i64Num();
      case "F":
        return this.f32();
      case "D":
        return this.f64();
      default:
        throw new Error(`bad prim ${code}`);
    }
  }

  classDesc() {
    const tag = this.u8();
    if (tag === TC_NULL) return null;
    if (tag === TC_REFERENCE) return this.getRef();
    if (tag === TC_CLASSDESC || tag === TC_PROXYCLASSDESC) {
      const h = this.allocHandle();
      let name;
      let flags = 0;
      const fields = [];
      if (tag === TC_PROXYCLASSDESC) {
        const n = this.i32();
        const ifaces = [];
        for (let i = 0; i < n; i++) ifaces.push(this.utf());
        name = `proxy:${ifaces.join(",")}`;
      } else {
        name = this.utf();
        this.take(8); // suid
        flags = this.u8();
        const fcount = this.u16();
        for (let i = 0; i < fcount; i++) {
          const code = String.fromCharCode(this.u8());
          const fname = this.utf();
          if (!PRIM_CODES.has(code)) {
            const ftTag = this.u8();
            if (ftTag === TC_REFERENCE) {
              this.getRef();
            } else if (ftTag === TC_STRING) {
              const th = this.allocHandle();
              this.handles[th] = this.utf();
            } else if (ftTag === TC_LONGSTRING) {
              const th = this.allocHandle();
              this.handles[th] = this.longUtf();
            } else {
              throw new Error(`expected field type string, got 0x${ftTag.toString(16)}`);
            }
          }
          fields.push({ code, name: fname });
        }
      }
      this.annotations();
      const sup = this.classDesc();
      const cd = { name, flags, fields, sup };
      this.handles[h] = cd;
      return cd;
    }
    throw new Error(`expected classDesc, got 0x${tag.toString(16)}`);
  }

  annotations() {
    const out = [];
    while (true) {
      const tag = this.u8();
      if (tag === TC_ENDBLOCKDATA) return out;
      if (tag === TC_BLOCKDATA) {
        out.push({ __bytes: this.take(this.u8()) });
      } else if (tag === TC_BLOCKDATALONG) {
        out.push({ __bytes: this.take(this.i32()) });
      } else {
        out.push(this.readTag(tag));
      }
    }
  }

  nextObject() {
    if (!this.hasHeader) {
      if (this.buf.length - this.pos < 4) return undefined;
      const magic = this.u16();
      const ver = this.u16();
      if (magic !== STREAM_MAGIC || ver !== STREAM_VERSION) {
        throw new Error(`bad Java stream header 0x${magic.toString(16)} v${ver}`);
      }
      this.hasHeader = true;
    }
    if (this.pos >= this.buf.length) return undefined;
    const start = this.pos;
    const nHandles = this.handles.length;
    try {
      const val = this.readTag(this.u8());
      this.compact();
      return val;
    } catch (err) {
      if (err instanceof TruncatedError) {
        this.pos = start;
        this.handles.length = nHandles;
        return undefined;
      }
      throw err;
    }
  }

  readTag(tag) {
    switch (tag) {
      case TC_NULL:
        return null;
      case TC_REFERENCE:
        return this.getRef();
      case TC_STRING: {
        const h = this.allocHandle();
        const s = this.utf();
        this.handles[h] = s;
        return s;
      }
      case TC_LONGSTRING: {
        const h = this.allocHandle();
        const s = this.longUtf();
        this.handles[h] = s;
        return s;
      }
      case TC_CLASSDESC:
      case TC_PROXYCLASSDESC:
        this.pos -= 1;
        return this.classDesc();
      case TC_CLASS:
        return this.classDesc();
      case TC_RESET:
        this.handles.length = 0;
        return this.readTag(this.u8());
      case TC_BLOCKDATA:
        return { __bytes: this.take(this.u8()) };
      case TC_BLOCKDATALONG:
        return { __bytes: this.take(this.i32()) };
      case TC_ENDBLOCKDATA:
        return null;
      case TC_ENUM: {
        this.classDesc();
        const h = this.allocHandle();
        const name = this.readTag(this.u8());
        this.handles[h] = name;
        return name;
      }
      case TC_ARRAY: {
        const cd = this.classDesc();
        const h = this.allocHandle();
        const n = this.i32();
        if (n < 0 || n > 10_000_000) throw new Error("bad array length");
        const code = cd.name.length === 2 ? cd.name[1] : "";
        if (PRIM_CODES.has(code)) {
          const bytes = this.take(n * PRIM_SIZE[code]);
          this.handles[h] = bytes;
          return bytes;
        }
        const items = new Array(n);
        this.handles[h] = items;
        for (let i = 0; i < n; i++) items[i] = this.readTag(this.u8());
        return items;
      }
      case TC_OBJECT: {
        const cd = this.classDesc();
        const h = this.allocHandle();
        const chain = [];
        for (let c = cd; c; c = c.sup) chain.push(c);
        chain.reverse();
        const fields = {};
        const ann = [];
        for (const c of chain) {
          if (c.flags & SC_EXTERNALIZABLE) {
            ann.push(...this.annotations());
            continue;
          }
          for (const f of c.fields) {
            if (PRIM_CODES.has(f.code)) {
              if (cd.name === "java.util.UUID" && f.code === "J") {
                fields[f.name] = this.i64Big();
              } else {
                fields[f.name] = this.prim(f.code);
              }
            } else {
              fields[f.name] = this.readTag(this.u8());
            }
          }
          if (c.flags & SC_WRITE_METHOD) {
            ann.push(...this.annotations());
          }
        }
        const result = finishObject(cd.name, fields, ann);
        this.handles[h] = result;
        return result;
      }
      case TC_EXCEPTION:
        throw new Error("stream carried TC_EXCEPTION");
      default:
        throw new Error(`unknown tag 0x${tag.toString(16)}`);
    }
  }
}

function finishObject(name, fields, ann) {
  if (name === "java.util.UUID") {
    const msb = BigInt.asUintN(64, BigInt(fields.mostSigBits ?? 0n));
    const lsb = BigInt.asUintN(64, BigInt(fields.leastSigBits ?? 0n));
    const hex = ((msb << 64n) | lsb).toString(16).padStart(32, "0");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  if (name.startsWith("java.lang.") && "value" in fields && Object.keys(fields).length === 1) {
    return fields.value;
  }
  if (
    name === "java.util.ArrayList" ||
    name === "java.util.LinkedList" ||
    name === "java.util.Vector" ||
    name === "java.util.concurrent.CopyOnWriteArrayList" ||
    name === "java.util.Stack"
  ) {
    return ann.filter((x) => !x || !x.__bytes);
  }
  if (name === "java.util.CollSer" || name === "java.util.Collections$CollSer") {
    const items = ann.filter((x) => !x || !x.__bytes);
    if (items.length === 1 && Array.isArray(items[0])) return items[0];
    return items;
  }
  if (name.startsWith("java.util.Collections$Unmodifiable") || name.startsWith("java.util.Collections$Synchronized")) {
    for (const k of ["list", "c", "coll", "set"]) {
      if (Array.isArray(fields[k])) return fields[k];
    }
  }
  return { __class: name, ...fields };
}

class LiveClient {
  constructor() {
    this.host = "";
    this.port = 38000;
    this.connected = false;
    this.error = null;
    this.indexing = "";
    this.stationsRev = 0;
    this.stations = new Map();
    this.clusters = new Map();
    this.quakes = new Map();
    this.socket = null;
    this.beatTimer = null;
    this.reconnectTimer = null;
    this.writer = null;
    this.reader = null;
    this.gen = 0;
  }

  ensureTarget(host, port = 38000) {
    if (!host) return;
    if (this.host === host && this.port === port && (this.socket || this.reconnectTimer)) return;
    this.host = host;
    this.port = port;
    this.gen += 1;
    this.cleanupSocket();
    this.connected = false;
    this.error = null;
    this.indexing = "";
    this.stations.clear();
    this.clusters.clear();
    this.quakes.clear();
    this.stationsRev += 1;
    this.connect(this.gen);
  }

  cleanupSocket() {
    if (this.beatTimer) {
      clearInterval(this.beatTimer);
      this.beatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch {
        // ignore
      }
      this.socket = null;
    }
  }

  connect(gen) {
    if (gen !== this.gen || !this.host) return;
    this.cleanupSocket();
    const writer = new JavaWriter();
    const reader = new JavaReader();
    this.writer = writer;
    this.reader = reader;

    const sock = net.createConnection({ host: this.host, port: this.port });
    this.socket = sock;
    sock.setTimeout(60_000);

    sock.on("connect", () => {
      if (gen !== this.gen) return;
      writer.writeHandshake(15);
      sock.write(writer.takeBytes());
      this.beatTimer = setInterval(() => {
        if (gen !== this.gen || sock.destroyed) return;
        writer.writeEmptyPacket("net.globalquake.api.packets.system.HeartbeatPacket");
        sock.write(writer.takeBytes());
      }, 10_000);
    });

    sock.on("data", (chunk) => {
      if (gen !== this.gen) return;
      reader.push(chunk);
      try {
        while (true) {
          const val = reader.nextObject();
          if (val === undefined) break;
          this.applyPacket(val, writer, sock);
        }
      } catch (err) {
        this.connected = false;
        this.error = err?.message || "stream parse error";
        this.scheduleReconnect(gen);
      }
    });

    sock.on("timeout", () => {
      if (gen !== this.gen) return;
      this.connected = false;
      this.error = "Timeout en puerto 38000";
      this.scheduleReconnect(gen);
    });

    sock.on("error", (err) => {
      if (gen !== this.gen) return;
      this.connected = false;
      this.error = err?.message || "connection error";
      this.scheduleReconnect(gen);
    });

    sock.on("close", () => {
      if (gen !== this.gen) return;
      this.connected = false;
      this.scheduleReconnect(gen);
    });
  }

  scheduleReconnect(gen) {
    if (gen !== this.gen) return;
    this.cleanupSocket();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(gen);
    }, 2500);
  }

  applyPacket(val, writer, sock) {
    if (!val || typeof val !== "object" || !val.__class) return;
    const simple = val.__class.split(".").pop();
    if (simple === "HandshakeSuccessfulPacket") {
      this.connected = true;
      this.error = null;
      writer.writeEmptyPacket("net.globalquake.api.packets.station.StationsRequestPacket");
      writer.writeEmptyPacket("net.globalquake.api.packets.earthquake.EarthquakesRequestPacket");
      sock.write(writer.takeBytes());
    } else if (simple === "TerminationPacket") {
      this.error = String(val.cause || "terminated");
      this.connected = false;
    } else if (simple === "StationsInfoPacket") {
      const idx = String(val.stationsIndexing || "");
      if (idx && idx !== this.indexing) {
        this.indexing = idx;
        this.stations.clear();
      }
      const list = Array.isArray(val.stationInfoDataList) ? val.stationInfoDataList : [];
      for (const item of list) {
        if (!item || typeof item.index !== "number") continue;
        const netCode = String(item.network || "");
        const staCode = String(item.station || "");
        const locCode = String(item.location || "");
        const code = locCode ? `${netCode}.${staCode}.${locCode}` : `${netCode}.${staCode}`;
        const ratio = Number(item.maxIntensity || 0);
        const eventMode = Boolean(item.eventMode);
        this.stations.set(item.index, {
          lat: Number(item.lat || 0),
          lon: Number(item.lon || 0),
          code,
          ratio,
          eventMode,
          hasData: ratio > 0 || eventMode,
        });
      }
      this.stationsRev += 1;
    } else if (simple === "StationsIntensityPacket") {
      const idx = String(val.stationsIndexing || "");
      if (idx && idx !== this.indexing) {
        this.indexing = idx;
        this.stations.clear();
        writer.writeEmptyPacket("net.globalquake.api.packets.station.StationsRequestPacket");
        sock.write(writer.takeBytes());
        return;
      }
      const list = Array.isArray(val.intensities) ? val.intensities : [];
      if (list.length > 0) {
        for (const item of list) {
          const st = this.stations.get(item.index);
          if (!st) continue;
          const ratio = Number(item.maxIntensity || 0);
          const delayS = Number(item.delayS ?? -1);
          const eventMode = Boolean(item.eventMode);
          st.ratio = ratio;
          st.eventMode = eventMode;
          st.hasData = delayS >= 0 && delayS < 300 && (ratio > 0 || eventMode);
        }
        this.stationsRev += 1;
      }
    } else if (simple === "ClusterPacket" && val.clusterData) {
      const cd = val.clusterData;
      if (cd.uuid) {
        this.clusters.set(cd.uuid, {
          uuid: cd.uuid,
          lat: Number(cd.centroidLat || 0),
          lon: Number(cd.centroidLon || 0),
          level: Number(cd.level || 0),
          updated_ms: Date.now(),
        });
      }
    } else if (simple === "ClusterRemovePacket" && val.uuid) {
      this.clusters.delete(val.uuid);
    } else if (simple === "HypocenterDataPacket") {
      const d = val.data;
      if (d && d.uuid) {
        const nextRev = Number(d.revisionID || 0);
        const prev = this.quakes.get(d.uuid);
        if (!(prev && prev.revision > 0 && nextRev > 0 && nextRev < prev.revision)) {
          this.quakes.set(d.uuid, {
            uuid: d.uuid,
            lat: Number(d.lat || 0),
            lon: Number(d.lon || 0),
            depth: Number(d.depth || 10),
            origin: Number(d.origin || 0),
            magnitude: Number(d.magnitude || 0),
            region: String(d.region || ""),
            max_pga: Number(d.maxPGA || 0),
            revision: nextRev,
            last_update: Number(d.lastUpdate || Date.now()),
            source: "native",
          });
        }
      }
      const cd = val.clusterData;
      if (cd && cd.uuid) {
        this.clusters.set(cd.uuid, {
          uuid: cd.uuid,
          lat: Number(cd.centroidLat || 0),
          lon: Number(cd.centroidLon || 0),
          level: Number(cd.level || 0),
          updated_ms: Date.now(),
        });
      }
    } else if (simple === "EarthquakeCheckPacket" && val.info) {
      const rev = Number(val.info.revisionID ?? 0);
      const uuid = val.info.uuid;
      if (uuid) {
        if (rev < 0) {
          this.quakes.delete(uuid);
        } else {
          const prev = this.quakes.get(uuid);
          if ((!prev || prev.revision < rev) && writer.writeEarthquakeRequest(uuid)) {
            sock.write(writer.takeBytes());
          }
        }
      }
    }
  }

  snapshot(sinceRev) {
    const now = Date.now();
    for (const [k, c] of this.clusters) {
      if (now - c.updated_ms > 120_000) this.clusters.delete(k);
    }
    for (const [k, q] of this.quakes) {
      if (now - q.last_update > 300_000) this.quakes.delete(k);
    }

    let activeStations = 0;
    for (const s of this.stations.values()) {
      if (s.hasData) activeStations += 1;
    }

    const out = {
      connected: this.connected,
      host: this.host,
      port: this.port,
      error: this.error,
      stations_rev: this.stationsRev,
      station_count: this.stations.size,
      active_stations: activeStations,
      clusters: Array.from(this.clusters.values()),
      quakes: Array.from(this.quakes.values()),
    };

    if (this.stationsRev !== sinceRev) {
      const arr = [];
      for (const s of this.stations.values()) {
        const flags = (s.eventMode ? 1 : 0) | (s.hasData ? 2 : 0);
        arr.push([
          Math.round(s.lon * 1000) / 1000,
          Math.round(s.lat * 1000) / 1000,
          Math.round(s.ratio * 100) / 100,
          flags,
          s.code,
        ]);
      }
      out.stations = arr;
    }
    return out;
  }
}

const singleton = new LiveClient();

export function getLiveFeedSnapshot(host, port = 38000, sinceRev = -1) {
  singleton.ensureTarget(host, port);
  return singleton.snapshot(sinceRev);
}

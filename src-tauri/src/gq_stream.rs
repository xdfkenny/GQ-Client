//! Minimal GlobalQuake 1.1.2 (compat v15) TCP native stream client.
//!
//! Connects to `gqproxy` on port 38000 (Java Object Serialization v5), requests
//! the full station inventory and active earthquakes, sends 10s heartbeats, and
//! maintains a live snapshot of stations, intensities, detection clusters, and
//! worldwide hypocenters for the Tauri frontend.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const STREAM_MAGIC: u16 = 0xACED;
const STREAM_VERSION: u16 = 5;

const TC_NULL: u8 = 0x70;
const TC_REFERENCE: u8 = 0x71;
const TC_CLASSDESC: u8 = 0x72;
const TC_OBJECT: u8 = 0x73;
const TC_STRING: u8 = 0x74;
const TC_ARRAY: u8 = 0x75;
const TC_CLASS: u8 = 0x76;
const TC_BLOCKDATA: u8 = 0x77;
const TC_ENDBLOCKDATA: u8 = 0x78;
const TC_RESET: u8 = 0x79;
const TC_BLOCKDATALONG: u8 = 0x7A;
const TC_EXCEPTION: u8 = 0x7B;
const TC_LONGSTRING: u8 = 0x7C;
const TC_PROXYCLASSDESC: u8 = 0x7D;
const TC_ENUM: u8 = 0x7E;

const SC_WRITE_METHOD: u8 = 0x01;
const SC_SERIALIZABLE: u8 = 0x02;
const SC_EXTERNALIZABLE: u8 = 0x04;
const BASE_HANDLE: u32 = 0x7E0000;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn parse_uuid_parts(s: &str) -> Option<(i64, i64)> {
    let hex: String = s.chars().filter(|c| *c != '-').collect();
    if hex.len() != 32 {
        return None;
    }
    let val = u128::from_str_radix(&hex, 16).ok()?;
    let msb = ((val >> 64) as u64) as i64;
    let lsb = (val as u64) as i64;
    Some((msb, lsb))
}

fn is_prim(code: u8) -> bool {
    matches!(code, b'Z' | b'B' | b'C' | b'S' | b'I' | b'J' | b'F' | b'D')
}

fn prim_size(code: u8) -> usize {
    match code {
        b'Z' | b'B' => 1,
        b'C' | b'S' => 2,
        b'I' | b'F' => 4,
        b'J' | b'D' => 8,
        _ => 0,
    }
}

// ------------------------------------------------------------------ JavaWriter

struct JavaWriter {
    buf: Vec<u8>,
    handles: HashMap<String, u32>,
    strings: HashMap<String, u32>,
    next_handle: u32,
}

impl JavaWriter {
    fn new() -> Self {
        let mut buf = Vec::with_capacity(512);
        buf.extend_from_slice(&[0xAC, 0xED, 0x00, 0x05]);
        Self {
            buf,
            handles: HashMap::new(),
            strings: HashMap::new(),
            next_handle: BASE_HANDLE,
        }
    }

    fn alloc(&mut self) -> u32 {
        let h = self.next_handle;
        self.next_handle += 1;
        h
    }

    fn take_bytes(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.buf)
    }

    fn utf(&mut self, s: &str) {
        let b = s.as_bytes();
        self.buf.extend_from_slice(&(b.len() as u16).to_be_bytes());
        self.buf.extend_from_slice(b);
    }

    fn write_string(&mut self, s: &str) {
        if let Some(&h) = self.strings.get(s) {
            self.buf.push(TC_REFERENCE);
            self.buf.extend_from_slice(&h.to_be_bytes());
            return;
        }
        let h = self.alloc();
        self.strings.insert(s.to_string(), h);
        let b = s.as_bytes();
        self.buf.push(TC_STRING);
        self.buf.extend_from_slice(&(b.len() as u16).to_be_bytes());
        self.buf.extend_from_slice(b);
    }

    fn class_desc(&mut self, name: &str, fields: &[(u8, &str, Option<&str>)]) {
        self.class_desc_with_suid(name, 0, fields);
    }

    fn class_desc_with_suid(
        &mut self,
        name: &str,
        suid: i64,
        fields: &[(u8, &str, Option<&str>)],
    ) {
        if let Some(&h) = self.handles.get(name) {
            self.buf.push(TC_REFERENCE);
            self.buf.extend_from_slice(&h.to_be_bytes());
            return;
        }
        let h = self.alloc();
        self.handles.insert(name.to_string(), h);
        self.buf.push(TC_CLASSDESC);
        self.utf(name);
        self.buf.extend_from_slice(&suid.to_be_bytes());
        self.buf.push(SC_SERIALIZABLE);
        self.buf.extend_from_slice(&(fields.len() as u16).to_be_bytes());
        for &(code, fname, ftype) in fields {
            self.buf.push(code);
            self.utf(fname);
            if let Some(t) = ftype {
                self.write_string(t);
            }
        }
        self.buf.push(TC_ENDBLOCKDATA);
        self.buf.push(TC_NULL);
    }

    fn write_uuid(&mut self, msb: i64, lsb: i64) {
        self.buf.push(TC_OBJECT);
        self.class_desc_with_suid(
            "java.util.UUID",
            -4856846361193249489i64,
            &[(b'J', "leastSigBits", None), (b'J', "mostSigBits", None)],
        );
        self.alloc();
        self.buf.extend_from_slice(&lsb.to_be_bytes());
        self.buf.extend_from_slice(&msb.to_be_bytes());
    }

    fn write_earthquake_request(&mut self, uuid: &str) -> bool {
        let Some((msb, lsb)) = parse_uuid_parts(uuid) else {
            return false;
        };
        self.buf.push(TC_OBJECT);
        self.class_desc(
            "net.globalquake.api.packets.earthquake.EarthquakeRequestPacket",
            &[(b'L', "uuid", Some("Ljava/util/UUID;"))],
        );
        self.alloc();
        self.write_uuid(msb, lsb);
        true
    }

    fn write_empty_packet(&mut self, class_name: &str) {
        self.buf.push(TC_OBJECT);
        self.class_desc(class_name, &[]);
        self.alloc();
    }

    fn write_handshake(&mut self, compat_version: i32) {
        self.buf.push(TC_OBJECT);
        self.class_desc(
            "net.globalquake.api.packets.system.HandshakePacket",
            &[
                (b'I', "compatVersion", None),
                (
                    b'L',
                    "clientConfig",
                    Some("Lnet/globalquake/api/data/system/ServerClientConfig;"),
                ),
            ],
        );
        self.alloc();
        self.buf.extend_from_slice(&compat_version.to_be_bytes());

        self.buf.push(TC_OBJECT);
        self.class_desc(
            "net.globalquake.api.data.system.ServerClientConfig",
            &[
                (b'Z', "earthquakeData", None),
                (b'Z', "stationData", None),
            ],
        );
        self.alloc();
        self.buf.push(1);
        self.buf.push(1);
    }
}

// ------------------------------------------------------------------ JavaReader

#[derive(Clone, Debug)]
struct FieldSpec {
    code: u8,
    name: String,
}

#[derive(Clone, Debug)]
struct ClassDesc {
    name: String,
    flags: u8,
    fields: Vec<FieldSpec>,
    sup: Option<Box<ClassDesc>>,
}

impl ClassDesc {
    fn chain(&self) -> Vec<&ClassDesc> {
        let mut out = Vec::new();
        let mut cur: Option<&ClassDesc> = Some(self);
        while let Some(c) = cur {
            out.push(c);
            cur = c.sup.as_deref();
        }
        out.reverse();
        out
    }
}

#[derive(Clone, Debug)]
enum JVal {
    Null,
    Bool(bool),
    Int(i64),
    Float(f64),
    Str(String),
    Uuid(String),
    List(Vec<JVal>),
    #[allow(dead_code)]
    Map(Vec<(JVal, JVal)>),
    #[allow(dead_code)]
    Bytes(Vec<u8>),
    ClassDesc(ClassDesc),
    Obj {
        name: String,
        fields: HashMap<String, JVal>,
    },
    Enum(String),
    End,
}

impl JVal {
    fn as_str(&self) -> Option<&str> {
        match self {
            JVal::Str(s) | JVal::Uuid(s) | JVal::Enum(s) => Some(s.as_str()),
            _ => None,
        }
    }

    fn as_f64(&self) -> Option<f64> {
        match self {
            JVal::Float(v) => Some(*v),
            JVal::Int(v) => Some(*v as f64),
            _ => None,
        }
    }

    fn as_i64(&self) -> Option<i64> {
        match self {
            JVal::Int(v) => Some(*v),
            JVal::Float(v) => Some(*v as i64),
            _ => None,
        }
    }

    fn as_bool(&self) -> Option<bool> {
        match self {
            JVal::Bool(b) => Some(*b),
            _ => None,
        }
    }

    fn as_list(&self) -> Option<&[JVal]> {
        match self {
            JVal::List(v) => Some(v.as_slice()),
            _ => None,
        }
    }

    fn field(&self, k: &str) -> Option<&JVal> {
        match self {
            JVal::Obj { fields, .. } => fields.get(k),
            _ => None,
        }
    }
}

enum ReadErr {
    Truncated,
    Invalid(String),
}

struct JavaReader {
    buf: Vec<u8>,
    pos: usize,
    handles: Vec<JVal>,
    has_header: bool,
}

impl JavaReader {
    fn new() -> Self {
        Self {
            buf: Vec::with_capacity(65536),
            pos: 0,
            handles: Vec::new(),
            has_header: false,
        }
    }

    fn push(&mut self, data: &[u8]) {
        self.buf.extend_from_slice(data);
    }

    fn compact(&mut self) {
        if self.pos > 32768 {
            self.buf.drain(0..self.pos);
            self.pos = 0;
        }
    }

    fn take(&mut self, n: usize) -> Result<&[u8], ReadErr> {
        if self.pos + n > self.buf.len() {
            return Err(ReadErr::Truncated);
        }
        let s = &self.buf[self.pos..self.pos + n];
        self.pos += n;
        Ok(s)
    }

    fn u8(&mut self) -> Result<u8, ReadErr> {
        let b = self.take(1)?;
        Ok(b[0])
    }

    fn u16(&mut self) -> Result<u16, ReadErr> {
        let b = self.take(2)?;
        Ok(u16::from_be_bytes([b[0], b[1]]))
    }

    fn i32(&mut self) -> Result<i32, ReadErr> {
        let b = self.take(4)?;
        Ok(i32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn i64(&mut self) -> Result<i64, ReadErr> {
        let b = self.take(8)?;
        Ok(i64::from_be_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    fn f32(&mut self) -> Result<f32, ReadErr> {
        let b = self.take(4)?;
        Ok(f32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn f64(&mut self) -> Result<f64, ReadErr> {
        let b = self.take(8)?;
        Ok(f64::from_be_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    fn mutf8(&mut self, n: usize) -> Result<String, ReadErr> {
        let b = self.take(n)?;
        Ok(String::from_utf8_lossy(b).into_owned())
    }

    fn utf(&mut self) -> Result<String, ReadErr> {
        let n = self.u16()? as usize;
        self.mutf8(n)
    }

    fn long_utf(&mut self) -> Result<String, ReadErr> {
        let n = self.i64()?;
        if n < 0 || n > (1 << 28) {
            return Err(ReadErr::Invalid("string too long".into()));
        }
        self.mutf8(n as usize)
    }

    fn alloc_handle(&mut self) -> usize {
        self.handles.push(JVal::Null);
        self.handles.len() - 1
    }

    fn get_ref(&mut self) -> Result<JVal, ReadErr> {
        let raw = self.i32()? as u32;
        if raw < BASE_HANDLE {
            return Err(ReadErr::Invalid(format!("bad handle {:#x}", raw)));
        }
        let idx = (raw - BASE_HANDLE) as usize;
        self.handles
            .get(idx)
            .cloned()
            .ok_or_else(|| ReadErr::Invalid(format!("missing handle {:#x}", raw)))
    }

    fn prim(&mut self, code: u8) -> Result<JVal, ReadErr> {
        match code {
            b'Z' => Ok(JVal::Bool(self.u8()? != 0)),
            b'B' => Ok(JVal::Int((self.u8()? as i8) as i64)),
            b'S' => {
                let b = self.take(2)?;
                Ok(JVal::Int(i16::from_be_bytes([b[0], b[1]]) as i64))
            }
            b'C' => {
                let c = self.u16()?;
                Ok(JVal::Str(
                    char::from_u32(c as u32)
                        .map(|ch| ch.to_string())
                        .unwrap_or_default(),
                ))
            }
            b'I' => Ok(JVal::Int(self.i32()? as i64)),
            b'J' => Ok(JVal::Int(self.i64()?)),
            b'F' => Ok(JVal::Float(self.f32()? as f64)),
            b'D' => Ok(JVal::Float(self.f64()?)),
            _ => Err(ReadErr::Invalid(format!("bad prim code {}", code))),
        }
    }

    fn class_desc(&mut self) -> Result<Option<ClassDesc>, ReadErr> {
        let tag = self.u8()?;
        match tag {
            TC_NULL => Ok(None),
            TC_REFERENCE => match self.get_ref()? {
                JVal::ClassDesc(cd) => Ok(Some(cd)),
                _ => Err(ReadErr::Invalid("handle is not a classDesc".into())),
            },
            TC_CLASSDESC | TC_PROXYCLASSDESC => {
                let h = self.alloc_handle();
                let (name, flags, fields) = if tag == TC_PROXYCLASSDESC {
                    let n = self.i32()?;
                    if n < 0 || n > 1024 {
                        return Err(ReadErr::Invalid("bad proxy iface count".into()));
                    }
                    let mut names = Vec::new();
                    for _ in 0..n {
                        names.push(self.utf()?);
                    }
                    (format!("proxy:{}", names.join(",")), 0u8, Vec::new())
                } else {
                    let name = self.utf()?;
                    let _suid = self.i64()?;
                    let flags = self.u8()?;
                    let fcount = self.u16()? as usize;
                    let mut fields = Vec::with_capacity(fcount);
                    for _ in 0..fcount {
                        let code = self.u8()?;
                        let fname = self.utf()?;
                        if !is_prim(code) {
                            let ft_tag = self.u8()?;
                            match ft_tag {
                                TC_REFERENCE => {
                                    let _ = self.get_ref()?;
                                }
                                TC_STRING => {
                                    let th = self.alloc_handle();
                                    let ftype = self.utf()?;
                                    self.handles[th] = JVal::Str(ftype);
                                }
                                TC_LONGSTRING => {
                                    let th = self.alloc_handle();
                                    let ftype = self.long_utf()?;
                                    self.handles[th] = JVal::Str(ftype);
                                }
                                _ => {
                                    return Err(ReadErr::Invalid(format!(
                                        "expected field type string, got {:#x}",
                                        ft_tag
                                    )));
                                }
                            }
                        }
                        fields.push(FieldSpec { code, name: fname });
                    }
                    (name, flags, fields)
                };
                self.annotations()?;
                let sup = self.class_desc()?.map(Box::new);
                let cd = ClassDesc {
                    name,
                    flags,
                    fields,
                    sup,
                };
                self.handles[h] = JVal::ClassDesc(cd.clone());
                Ok(Some(cd))
            }
            _ => Err(ReadErr::Invalid(format!(
                "expected classDesc, got {:#x}",
                tag
            ))),
        }
    }

    fn annotations(&mut self) -> Result<Vec<JVal>, ReadErr> {
        let mut out = Vec::new();
        loop {
            let tag = self.u8()?;
            if tag == TC_ENDBLOCKDATA {
                return Ok(out);
            }
            match tag {
                TC_BLOCKDATA => {
                    let n = self.u8()? as usize;
                    let b = self.take(n)?.to_vec();
                    out.push(JVal::Bytes(b));
                }
                TC_BLOCKDATALONG => {
                    let n = self.i32()?;
                    if n < 0 {
                        return Err(ReadErr::Invalid("negative blockdata".into()));
                    }
                    let b = self.take(n as usize)?.to_vec();
                    out.push(JVal::Bytes(b));
                }
                other => out.push(self.read_tag(other)?),
            }
        }
    }

    fn next_object(&mut self) -> Result<Option<JVal>, ReadErr> {
        if !self.has_header {
            if self.buf.len() - self.pos < 4 {
                return Ok(None);
            }
            let magic = self.u16()?;
            let ver = self.u16()?;
            if magic != STREAM_MAGIC || ver != STREAM_VERSION {
                return Err(ReadErr::Invalid(format!(
                    "bad Java stream header {:#x} v{}",
                    magic, ver
                )));
            }
            self.has_header = true;
        }
        if self.pos >= self.buf.len() {
            return Ok(None);
        }
        let start = self.pos;
        let n_handles = self.handles.len();
        let tag = self.u8()?;
        match self.read_tag(tag) {
            Ok(val) => {
                self.compact();
                Ok(Some(val))
            }
            Err(ReadErr::Truncated) => {
                self.pos = start;
                self.handles.truncate(n_handles);
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }

    fn read_tag(&mut self, tag: u8) -> Result<JVal, ReadErr> {
        match tag {
            TC_NULL => Ok(JVal::Null),
            TC_REFERENCE => self.get_ref(),
            TC_STRING => {
                let h = self.alloc_handle();
                let s = self.utf()?;
                self.handles[h] = JVal::Str(s.clone());
                Ok(JVal::Str(s))
            }
            TC_LONGSTRING => {
                let h = self.alloc_handle();
                let s = self.long_utf()?;
                self.handles[h] = JVal::Str(s.clone());
                Ok(JVal::Str(s))
            }
            TC_CLASSDESC | TC_PROXYCLASSDESC => {
                self.pos -= 1;
                Ok(match self.class_desc()? {
                    Some(cd) => JVal::ClassDesc(cd),
                    None => JVal::Null,
                })
            }
            TC_CLASS => Ok(match self.class_desc()? {
                Some(cd) => JVal::ClassDesc(cd),
                None => JVal::Null,
            }),
            TC_RESET => {
                self.handles.clear();
                let next = self.u8()?;
                self.read_tag(next)
            }
            TC_BLOCKDATA => {
                let n = self.u8()? as usize;
                Ok(JVal::Bytes(self.take(n)?.to_vec()))
            }
            TC_BLOCKDATALONG => {
                let n = self.i32()?;
                if n < 0 {
                    return Err(ReadErr::Invalid("negative blockdata".into()));
                }
                Ok(JVal::Bytes(self.take(n as usize)?.to_vec()))
            }
            TC_ENDBLOCKDATA => Ok(JVal::End),
            TC_ENUM => {
                let _cd = self.class_desc()?;
                let h = self.alloc_handle();
                let next = self.u8()?;
                let name = self.read_tag(next)?;
                let s = name.as_str().unwrap_or("").to_string();
                let val = JVal::Enum(s);
                self.handles[h] = val.clone();
                Ok(val)
            }
            TC_ARRAY => {
                let cd = self
                    .class_desc()?
                    .ok_or_else(|| ReadErr::Invalid("null array classDesc".into()))?;
                let h = self.alloc_handle();
                let n = self.i32()?;
                if n < 0 || n > 10_000_000 {
                    return Err(ReadErr::Invalid("bad array length".into()));
                }
                let n = n as usize;
                let code = cd.name.as_bytes().get(1).copied().unwrap_or(0);
                if cd.name.len() == 2 && is_prim(code) {
                    let total = n * prim_size(code);
                    let raw = self.take(total)?.to_vec();
                    let val = if code == b'B' {
                        JVal::Bytes(raw)
                    } else {
                        JVal::Bytes(Vec::new())
                    };
                    self.handles[h] = val.clone();
                    return Ok(val);
                }
                let mut items = Vec::with_capacity(n.min(4096));
                self.handles[h] = JVal::List(Vec::new());
                for _ in 0..n {
                    let t = self.u8()?;
                    items.push(self.read_tag(t)?);
                }
                let val = JVal::List(items);
                self.handles[h] = val.clone();
                Ok(val)
            }
            TC_OBJECT => {
                let cd = self
                    .class_desc()?
                    .ok_or_else(|| ReadErr::Invalid("null object classDesc".into()))?;
                let h = self.alloc_handle();
                let mut fields = HashMap::new();
                let mut ann = Vec::new();
                for c in cd.chain() {
                    if c.flags & SC_EXTERNALIZABLE != 0 {
                        ann.extend(self.annotations()?);
                        continue;
                    }
                    for f in &c.fields {
                        let v = if is_prim(f.code) {
                            self.prim(f.code)?
                        } else {
                            let t = self.u8()?;
                            self.read_tag(t)?
                        };
                        fields.insert(f.name.clone(), v);
                    }
                    if c.flags & SC_WRITE_METHOD != 0 {
                        ann.extend(self.annotations()?);
                    }
                }
                let result = finish_object(&cd.name, fields, ann);
                if h < self.handles.len() {
                    self.handles[h] = result.clone();
                }
                Ok(result)
            }
            TC_EXCEPTION => Err(ReadErr::Invalid("stream carried TC_EXCEPTION".into())),
            other => Err(ReadErr::Invalid(format!("unknown tag {:#x}", other))),
        }
    }
}

fn finish_object(name: &str, fields: HashMap<String, JVal>, ann: Vec<JVal>) -> JVal {
    if name == "java.util.UUID" {
        let msb = fields.get("mostSigBits").and_then(|v| v.as_i64()).unwrap_or(0) as u64;
        let lsb = fields.get("leastSigBits").and_then(|v| v.as_i64()).unwrap_or(0) as u64;
        let u = ((msb as u128) << 64) | (lsb as u128);
        return JVal::Uuid(format!(
            "{:08x}-{:04x}-{:04x}-{:04x}-{:012x}",
            (u >> 96) as u32,
            ((u >> 80) & 0xFFFF) as u16,
            ((u >> 64) & 0xFFFF) as u16,
            ((u >> 48) & 0xFFFF) as u16,
            (u & 0xFFFF_FFFF_FFFF) as u64
        ));
    }
    if name.starts_with("java.lang.") && fields.len() == 1 {
        if let Some(v) = fields.get("value") {
            return v.clone();
        }
    }
    if matches!(
        name,
        "java.util.ArrayList"
            | "java.util.LinkedList"
            | "java.util.Vector"
            | "java.util.concurrent.CopyOnWriteArrayList"
            | "java.util.Stack"
    ) {
        let items = ann
            .into_iter()
            .filter(|x| !matches!(x, JVal::Bytes(_)))
            .collect();
        return JVal::List(items);
    }
    if matches!(
        name,
        "java.util.HashMap"
            | "java.util.Hashtable"
            | "java.util.LinkedHashMap"
            | "java.util.TreeMap"
    ) {
        let items: Vec<JVal> = ann
            .into_iter()
            .filter(|x| !matches!(x, JVal::Bytes(_)))
            .collect();
        let mut pairs = Vec::new();
        for chunk in items.chunks_exact(2) {
            pairs.push((chunk[0].clone(), chunk[1].clone()));
        }
        return JVal::Map(pairs);
    }
    if name == "java.util.CollSer" || name == "java.util.Collections$CollSer" {
        let items: Vec<JVal> = ann
            .into_iter()
            .filter(|x| !matches!(x, JVal::Bytes(_)))
            .collect();
        if items.len() == 1 {
            if let JVal::List(inner) = &items[0] {
                return JVal::List(inner.clone());
            }
        }
        return JVal::List(items);
    }
    if name.starts_with("java.util.Collections$Unmodifiable")
        || name.starts_with("java.util.Collections$Synchronized")
    {
        for k in ["list", "c", "coll", "set"] {
            if let Some(v @ JVal::List(_)) = fields.get(k) {
                return v.clone();
            }
        }
    }
    JVal::Obj {
        name: name.to_string(),
        fields,
    }
}

// ---------------------------------------------------------------- LiveFeedState

#[derive(Clone)]
struct StationRow {
    lat: f32,
    lon: f32,
    code: String,
    ratio: f32,
    delay_s: f32,
    event_mode: bool,
    has_data: bool,
}

#[derive(Clone)]
struct ClusterRow {
    uuid: String,
    lat: f64,
    lon: f64,
    level: i32,
    updated_ms: u64,
}

#[derive(Clone)]
struct QuakeRow {
    uuid: String,
    lat: f64,
    lon: f64,
    depth: f64,
    origin: i64,
    magnitude: f64,
    region: String,
    max_pga: f64,
    revision: i32,
    last_update: i64,
}

struct FeedInner {
    target_host: String,
    target_port: u16,
    generation: u64,
    connected: bool,
    error: Option<String>,
    indexing: String,
    stations_rev: u64,
    stations: HashMap<i32, StationRow>,
    clusters: HashMap<String, ClusterRow>,
    quakes: HashMap<String, QuakeRow>,
}

impl FeedInner {
    fn reset_data(&mut self) {
        self.connected = false;
        self.indexing.clear();
        self.stations.clear();
        self.clusters.clear();
        self.quakes.clear();
        self.stations_rev += 1;
    }

    fn apply_packet(&mut self, val: JVal, writer: &mut JavaWriter, stream: &mut TcpStream) {
        let JVal::Obj { name, fields } = val else {
            return;
        };
        let simple = name.rsplit('.').next().unwrap_or("");
        match simple {
            "HandshakeSuccessfulPacket" => {
                self.connected = true;
                self.error = None;
                writer.write_empty_packet("net.globalquake.api.packets.station.StationsRequestPacket");
                writer.write_empty_packet("net.globalquake.api.packets.earthquake.EarthquakesRequestPacket");
                let out = writer.take_bytes();
                let _ = stream.write_all(&out);
            }
            "TerminationPacket" => {
                let cause = fields
                    .get("cause")
                    .and_then(|v| v.as_str())
                    .unwrap_or("terminated");
                self.error = Some(cause.to_string());
                self.connected = false;
            }
            "StationsInfoPacket" => {
                let idx = fields
                    .get("stationsIndexing")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if !idx.is_empty() && idx != self.indexing {
                    self.indexing = idx.to_string();
                    self.stations.clear();
                }
                if let Some(list) = fields.get("stationInfoDataList").and_then(|v| v.as_list()) {
                    for item in list {
                        let Some(index) = item.field("index").and_then(|v| v.as_i64()) else {
                            continue;
                        };
                        let lat = item.field("lat").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
                        let lon = item.field("lon").and_then(|v| v.as_f64()).unwrap_or(0.0) as f32;
                        let net = item.field("network").and_then(|v| v.as_str()).unwrap_or("");
                        let sta = item.field("station").and_then(|v| v.as_str()).unwrap_or("");
                        let loc = item.field("location").and_then(|v| v.as_str()).unwrap_or("");
                        let ratio = item
                            .field("maxIntensity")
                            .and_then(|v| v.as_f64())
                            .unwrap_or(0.0) as f32;
                        let event_mode = item
                            .field("eventMode")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        let code = if loc.is_empty() {
                            format!("{}.{}", net, sta)
                        } else {
                            format!("{}.{}.{}", net, sta, loc)
                        };
                        let has_data = ratio > 0.0 || event_mode;
                        self.stations.insert(
                            index as i32,
                            StationRow {
                                lat,
                                lon,
                                code,
                                ratio,
                                delay_s: 0.0,
                                event_mode,
                                has_data,
                            },
                        );
                    }
                    self.stations_rev += 1;
                }
            }
            "StationsIntensityPacket" => {
                let idx = fields
                    .get("stationsIndexing")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if !idx.is_empty() && idx != self.indexing {
                    self.indexing = idx.to_string();
                    self.stations.clear();
                    writer.write_empty_packet("net.globalquake.api.packets.station.StationsRequestPacket");
                    let out = writer.take_bytes();
                    let _ = stream.write_all(&out);
                    return;
                }
                if let Some(list) = fields.get("intensities").and_then(|v| v.as_list()) {
                    if !list.is_empty() {
                        for item in list {
                            let Some(index) = item.field("index").and_then(|v| v.as_i64()) else {
                                continue;
                            };
                            if let Some(st) = self.stations.get_mut(&(index as i32)) {
                                let ratio = item
                                    .field("maxIntensity")
                                    .and_then(|v| v.as_f64())
                                    .unwrap_or(0.0) as f32;
                                let delay_s = item
                                    .field("delayS")
                                    .and_then(|v| v.as_f64())
                                    .unwrap_or(-1.0) as f32;
                                let event_mode = item
                                    .field("eventMode")
                                    .and_then(|v| v.as_bool())
                                    .unwrap_or(false);
                                st.ratio = ratio;
                                st.delay_s = delay_s;
                                st.event_mode = event_mode;
                                st.has_data = (delay_s >= 0.0 && delay_s < 300.0)
                                    && (ratio > 0.0 || event_mode);
                            }
                        }
                        self.stations_rev += 1;
                    }
                }
            }
            "ClusterPacket" => {
                if let Some(cd) = fields.get("clusterData") {
                    if let Some(uuid) = cd.field("uuid").and_then(|v| v.as_str()) {
                        let lat = cd.field("centroidLat").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let lon = cd.field("centroidLon").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let level = cd.field("level").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
                        self.clusters.insert(
                            uuid.to_string(),
                            ClusterRow {
                                uuid: uuid.to_string(),
                                lat,
                                lon,
                                level,
                                updated_ms: now_ms(),
                            },
                        );
                    }
                }
            }
            "ClusterRemovePacket" => {
                if let Some(uuid) = fields.get("uuid").and_then(|v| v.as_str()) {
                    self.clusters.remove(uuid);
                }
            }
            "HypocenterDataPacket" => {
                if let Some(data) = fields.get("data") {
                    if let Some(uuid) = data.field("uuid").and_then(|v| v.as_str()) {
                        let row = QuakeRow {
                            uuid: uuid.to_string(),
                            lat: data.field("lat").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            lon: data.field("lon").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            depth: data.field("depth").and_then(|v| v.as_f64()).unwrap_or(10.0),
                            origin: data.field("origin").and_then(|v| v.as_i64()).unwrap_or(0),
                            magnitude: data
                                .field("magnitude")
                                .and_then(|v| v.as_f64())
                                .unwrap_or(0.0),
                            region: data
                                .field("region")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                            max_pga: data.field("maxPGA").and_then(|v| v.as_f64()).unwrap_or(0.0),
                            revision: data
                                .field("revisionID")
                                .and_then(|v| v.as_i64())
                                .unwrap_or(0) as i32,
                            last_update: data
                                .field("lastUpdate")
                                .and_then(|v| v.as_i64())
                                .unwrap_or_else(|| now_ms() as i64),
                        };
                        let keep = match self.quakes.get(uuid) {
                            Some(prev) if prev.revision > 0 && row.revision > 0 && row.revision < prev.revision => false,
                            _ => true,
                        };
                        if keep {
                            self.quakes.insert(uuid.to_string(), row);
                        }
                    }
                }
                if let Some(cd) = fields.get("clusterData") {
                    if let Some(uuid) = cd.field("uuid").and_then(|v| v.as_str()) {
                        let lat = cd.field("centroidLat").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let lon = cd.field("centroidLon").and_then(|v| v.as_f64()).unwrap_or(0.0);
                        let level = cd.field("level").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
                        self.clusters.insert(
                            uuid.to_string(),
                            ClusterRow {
                                uuid: uuid.to_string(),
                                lat,
                                lon,
                                level,
                                updated_ms: now_ms(),
                            },
                        );
                    }
                }
            }
            "EarthquakeCheckPacket" => {
                if let Some(info) = fields.get("info") {
                    let rev = info.field("revisionID").and_then(|v| v.as_i64()).unwrap_or(0);
                    if let Some(uuid) = info.field("uuid").and_then(|v| v.as_str()) {
                        if rev < 0 {
                            self.quakes.remove(uuid);
                        } else {
                            let need = self
                                .quakes
                                .get(uuid)
                                .map(|q| q.revision < rev as i32)
                                .unwrap_or(true);
                            if need && writer.write_earthquake_request(uuid) {
                                let out = writer.take_bytes();
                                let _ = stream.write_all(&out);
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

#[derive(Clone)]
pub struct LiveFeedHandle {
    inner: Arc<Mutex<FeedInner>>,
}

impl LiveFeedHandle {
    pub fn new() -> Self {
        let inner = Arc::new(Mutex::new(FeedInner {
            target_host: String::new(),
            target_port: 38000,
            generation: 0,
            connected: false,
            error: None,
            indexing: String::new(),
            stations_rev: 0,
            stations: HashMap::new(),
            clusters: HashMap::new(),
            quakes: HashMap::new(),
        }));
        let worker_inner = Arc::clone(&inner);
        thread::Builder::new()
            .name("gq-stream".into())
            .spawn(move || run_worker(worker_inner))
            .expect("failed to spawn gq-stream worker");
        Self { inner }
    }

    pub fn ensure_target(&self, host: &str, port: u16) {
        let mut g = self.inner.lock().unwrap();
        if g.target_host != host || g.target_port != port {
            g.target_host = host.to_string();
            g.target_port = port;
            g.generation += 1;
            g.reset_data();
        }
    }

    pub fn snapshot(&self, since_rev: i64) -> serde_json::Value {
        let mut g = self.inner.lock().unwrap();
        let now = now_ms();
        g.clusters.retain(|_, c| now.saturating_sub(c.updated_ms) < 120_000);
        let now_i64 = now as i64;
        g.quakes.retain(|_, q| now_i64.saturating_sub(q.last_update) < 300_000);

        let active_stations = g.stations.values().filter(|s| s.has_data).count();
        let clusters: Vec<serde_json::Value> = g
            .clusters
            .values()
            .map(|c| {
                serde_json::json!({
                    "uuid": c.uuid,
                    "lat": c.lat,
                    "lon": c.lon,
                    "level": c.level,
                    "updated_ms": c.updated_ms
                })
            })
            .collect();
        let quakes: Vec<serde_json::Value> = g
            .quakes
            .values()
            .map(|q| {
                serde_json::json!({
                    "uuid": q.uuid,
                    "lat": q.lat,
                    "lon": q.lon,
                    "depth": q.depth,
                    "origin": q.origin,
                    "magnitude": q.magnitude,
                    "region": q.region,
                    "max_pga": q.max_pga,
                    "revision": q.revision,
                    "last_update": q.last_update,
                    "source": "native"
                })
            })
            .collect();

        // A negative revision means "everything" (the first poll). Comparing
        // the revision as i64 keeps that contract identical to the JS mirror.
        let stations_json = if since_rev < 0 || g.stations_rev as i64 != since_rev {
            let arr: Vec<serde_json::Value> = g
                .stations
                .values()
                .map(|s| {
                    let flags = (if s.event_mode { 1 } else { 0 }) | (if s.has_data { 2 } else { 0 });
                    let lon = ((s.lon as f64) * 1000.0).round() / 1000.0;
                    let lat = ((s.lat as f64) * 1000.0).round() / 1000.0;
                    let ratio = ((s.ratio as f64) * 100.0).round() / 100.0;
                    serde_json::json!([lon, lat, ratio, flags, s.code])
                })
                .collect();
            Some(arr)
        } else {
            None
        };

        let mut out = serde_json::json!({
            "connected": g.connected,
            "host": g.target_host,
            "port": g.target_port,
            "error": g.error,
            "stations_rev": g.stations_rev,
            "station_count": g.stations.len(),
            "active_stations": active_stations,
            "clusters": clusters,
            "quakes": quakes
        });
        if let Some(st) = stations_json {
            out["stations"] = serde_json::Value::Array(st);
        }
        out
    }
}

fn resolve_addr(host: &str, port: u16) -> Result<SocketAddr, String> {
    (host, port)
        .to_socket_addrs()
        .map_err(|e| e.to_string())?
        .next()
        .ok_or_else(|| format!("Cannot resolve {}:{}", host, port))
}

fn run_worker(inner: Arc<Mutex<FeedInner>>) {
    let mut backoff = 2u64;
    loop {
        let (host, port, target_gen) = {
            let g = inner.lock().unwrap();
            (g.target_host.clone(), g.target_port, g.generation)
        };
        if host.is_empty() {
            thread::sleep(Duration::from_millis(250));
            continue;
        }

        let addr = match resolve_addr(&host, port) {
            Ok(a) => a,
            Err(e) => {
                {
                    let mut g = inner.lock().unwrap();
                    if g.generation == target_gen {
                        g.connected = false;
                        g.error = Some(e);
                    }
                }
                thread::sleep(Duration::from_secs(backoff));
                backoff = (backoff * 2).min(10);
                continue;
            }
        };

        let mut stream = match TcpStream::connect_timeout(&addr, Duration::from_secs(4)) {
            Ok(s) => s,
            Err(e) => {
                {
                    let mut g = inner.lock().unwrap();
                    if g.generation == target_gen {
                        g.connected = false;
                        g.error = Some(e.to_string());
                    }
                }
                thread::sleep(Duration::from_secs(backoff));
                backoff = (backoff * 2).min(10);
                continue;
            }
        };
        let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

        let mut writer = JavaWriter::new();
        writer.write_handshake(15);
        let init_bytes = writer.take_bytes();
        if stream.write_all(&init_bytes).is_err() {
            thread::sleep(Duration::from_secs(2));
            continue;
        }

        backoff = 2;
        let mut reader = JavaReader::new();
        let mut buf = [0u8; 65536];
        let mut last_beat = Instant::now();
        let mut last_data = Instant::now();

        loop {
            {
                let g = inner.lock().unwrap();
                if g.generation != target_gen {
                    break;
                }
            }
            if last_beat.elapsed() >= Duration::from_secs(10) {
                writer.write_empty_packet("net.globalquake.api.packets.system.HeartbeatPacket");
                let beat = writer.take_bytes();
                if stream.write_all(&beat).is_err() {
                    break;
                }
                last_beat = Instant::now();
            }
            match stream.read(&mut buf) {
                Ok(0) => {
                    let mut g = inner.lock().unwrap();
                    if g.generation == target_gen {
                        g.connected = false;
                        g.error = Some("Conexión cerrada por el servidor".into());
                    }
                    break;
                }
                Ok(n) => {
                    last_data = Instant::now();
                    reader.push(&buf[..n]);
                    let mut invalid = false;
                    loop {
                        match reader.next_object() {
                            Ok(Some(val)) => {
                                let mut g = inner.lock().unwrap();
                                if g.generation != target_gen {
                                    invalid = true;
                                    break;
                                }
                                g.apply_packet(val, &mut writer, &mut stream);
                            }
                            Ok(None) => break,
                            Err(ReadErr::Truncated) => break,
                            Err(ReadErr::Invalid(msg)) => {
                                let mut g = inner.lock().unwrap();
                                if g.generation == target_gen {
                                    g.connected = false;
                                    g.error = Some(msg);
                                }
                                invalid = true;
                                break;
                            }
                        }
                    }
                    if invalid {
                        break;
                    }
                }
                Err(e)
                    if e.kind() == std::io::ErrorKind::WouldBlock
                        || e.kind() == std::io::ErrorKind::TimedOut =>
                {
                    if last_data.elapsed() > Duration::from_secs(75) {
                        let mut g = inner.lock().unwrap();
                        if g.generation == target_gen {
                            g.connected = false;
                            g.error = Some("Timeout sin datos en puerto 38000".into());
                        }
                        break;
                    }
                }
                Err(e) => {
                    let mut g = inner.lock().unwrap();
                    if g.generation == target_gen {
                        g.connected = false;
                        g.error = Some(e.to_string());
                    }
                    break;
                }
            }
        }
        thread::sleep(Duration::from_secs(2));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_station() -> StationRow {
        StationRow {
            lat: 10.5,
            lon: -66.9,
            code: "AM.TEST".into(),
            ratio: 0.0,
            delay_s: 0.0,
            event_mode: false,
            has_data: false,
        }
    }

    #[test]
    fn station_snapshot_respects_negative_revision() {
        let feed = LiveFeedHandle::new();
        {
            let mut g = feed.inner.lock().unwrap();
            g.stations.insert(1, sample_station());
            g.stations_rev = 7;
        }

        // The first poll sends -1, which must return the full list even though
        // the feed's own revision is a u64 that can never equal -1.
        let first = feed.snapshot(-1);
        assert_eq!(
            first["stations"].as_array().map(Vec::len),
            Some(1),
            "-1 must send the full station list"
        );
        assert_eq!(first["stations_rev"], 7);

        // The same revision again: no station payload, so the frontend keeps
        // its cached copy instead of re-downloading every 400 ms.
        assert!(feed.snapshot(7).get("stations").is_none());

        // Any other revision (stale, or after a reconnect reset) resends.
        assert_eq!(
            feed.snapshot(6)["stations"].as_array().map(Vec::len),
            Some(1)
        );
        assert_eq!(
            feed.snapshot(0)["stations"].as_array().map(Vec::len),
            Some(1)
        );
    }
}

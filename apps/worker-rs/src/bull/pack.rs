//! MessagePack encoding the way BullMQ's `msgpackr` Packr (`useRecords: false`,
//! `encodeUndefinedAsNil: true`) writes it, so the Lua scripts (`cmsgpack.unpack`) see the same
//! values. Dragonfly runs Lua 5.4, where integers and floats are different subtypes, so the
//! number rule matters: a whole number in the 32-bit range is an integer, anything else (a
//! millisecond timestamp included) is a float64, exactly like msgpackr.

use serde_json::Value as Json;

/// A value to pack. `Nil` stands for JS `undefined`/`null` (both become nil).
#[derive(Clone, Debug, PartialEq)]
pub enum P {
    Nil,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<P>),
    /// Keys keep their insertion order, like a JS object.
    Map(Vec<(String, P)>),
}

impl P {
    pub fn s(v: impl Into<String>) -> P {
        P::Str(v.into())
    }
    pub fn n(v: impl Into<f64>) -> P {
        P::Num(v.into())
    }
    pub fn map(entries: Vec<(&str, P)>) -> P {
        P::Map(entries.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
    }
    /// From JSON (a job's stored `opts`), keeping key order (serde_json `preserve_order` is not
    /// needed: callers that care about order build maps by hand).
    pub fn from_json(v: &Json) -> P {
        match v {
            Json::Null => P::Nil,
            Json::Bool(b) => P::Bool(*b),
            Json::Number(n) => P::Num(n.as_f64().unwrap_or(0.0)),
            Json::String(s) => P::Str(s.clone()),
            Json::Array(a) => P::Arr(a.iter().map(P::from_json).collect()),
            Json::Object(o) => P::Map(o.iter().map(|(k, v)| (k.clone(), P::from_json(v))).collect()),
        }
    }
}

pub fn pack(v: &P) -> Vec<u8> {
    let mut out = Vec::with_capacity(64);
    write(&mut out, v);
    out
}

fn write(o: &mut Vec<u8>, v: &P) {
    match v {
        P::Nil => o.push(0xc0),
        P::Bool(b) => o.push(if *b { 0xc3 } else { 0xc2 }),
        P::Num(x) => write_num(o, *x),
        P::Str(s) => write_str(o, s),
        P::Arr(a) => {
            let n = a.len();
            if n < 16 {
                o.push(0x90 | n as u8);
            } else if n < 0x10000 {
                o.push(0xdc);
                o.extend_from_slice(&(n as u16).to_be_bytes());
            } else {
                o.push(0xdd);
                o.extend_from_slice(&(n as u32).to_be_bytes());
            }
            for x in a {
                write(o, x);
            }
        }
        P::Map(m) => {
            let n = m.len();
            if n < 16 {
                o.push(0x80 | n as u8);
            } else if n < 0x10000 {
                o.push(0xde);
                o.extend_from_slice(&(n as u16).to_be_bytes());
            } else {
                o.push(0xdf);
                o.extend_from_slice(&(n as u32).to_be_bytes());
            }
            for (k, x) in m {
                write_str(o, k);
                write(o, x);
            }
        }
    }
}

fn write_num(o: &mut Vec<u8>, x: f64) {
    let is_int = x.fract() == 0.0 && x.is_finite();
    if is_int && (0.0..=4294967295.0).contains(&x) {
        let v = x as u64;
        if v < 0x80 {
            o.push(v as u8);
        } else if v < 0x100 {
            o.push(0xcc);
            o.push(v as u8);
        } else if v < 0x10000 {
            o.push(0xcd);
            o.extend_from_slice(&(v as u16).to_be_bytes());
        } else {
            o.push(0xce);
            o.extend_from_slice(&(v as u32).to_be_bytes());
        }
    } else if is_int && (-2147483648.0..0.0).contains(&x) {
        let v = x as i64;
        if v >= -0x20 {
            o.push((0x100 + v) as u8);
        } else if v >= -0x80 {
            o.push(0xd0);
            o.push((v + 0x100) as u8);
        } else if v >= -0x8000 {
            o.push(0xd1);
            o.extend_from_slice(&(v as i16).to_be_bytes());
        } else {
            o.push(0xd2);
            o.extend_from_slice(&(v as i32).to_be_bytes());
        }
    } else {
        o.push(0xcb);
        o.extend_from_slice(&x.to_be_bytes());
    }
}

fn write_str(o: &mut Vec<u8>, s: &str) {
    let b = s.as_bytes();
    let n = b.len();
    if n < 32 {
        o.push(0xa0 | n as u8);
    } else if n < 0x100 {
        o.push(0xd9);
        o.push(n as u8);
    } else if n < 0x10000 {
        o.push(0xda);
        o.extend_from_slice(&(n as u16).to_be_bytes());
    } else {
        o.push(0xdb);
        o.extend_from_slice(&(n as u32).to_be_bytes());
    }
    o.extend_from_slice(b);
}

#[cfg(test)]
mod tests {
    use super::*;

    // Byte strings produced by msgpackr 2.0.5 (`new Packr({ useRecords: false,
    // encodeUndefinedAsNil: true }).pack(...)`), see tools/msgpack-fixtures.ts.
    #[test]
    fn numbers_like_msgpackr() {
        assert_eq!(pack(&P::n(5)), vec![0x05]);
        assert_eq!(pack(&P::n(200)), vec![0xcc, 200]);
        assert_eq!(pack(&P::n(30000)), vec![0xcd, 0x75, 0x30]);
        assert_eq!(pack(&P::n(-1)), vec![0xff]);
        assert_eq!(pack(&P::n(-100)), vec![0xd0, 0x9c]);
        // A ms timestamp is past 32 bits: float64.
        let ts = pack(&P::n(1766570000000.0));
        assert_eq!(ts[0], 0xcb);
        assert_eq!(pack(&P::n(1.5))[0], 0xcb);
    }

    #[test]
    fn map_and_strings() {
        let v = P::map(vec![("token", P::s("abc")), ("name", P::Nil), ("x", P::Bool(true))]);
        assert_eq!(
            pack(&v),
            vec![0x83, 0xa5, b't', b'o', b'k', b'e', b'n', 0xa3, b'a', b'b', b'c', 0xa4, b'n', b'a', b'm', b'e', 0xc0, 0xa1, b'x', 0xc3]
        );
    }
}

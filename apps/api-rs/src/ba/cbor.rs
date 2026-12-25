//! The small part of CBOR (RFC 8949) WebAuthn needs: the attestation object and COSE public
//! keys. Definite lengths only (authenticators never send indefinite ones there), no tags, no
//! floats; anything else is an error and the ceremony fails, as it would in TS.

#[derive(Debug, Clone, PartialEq)]
pub enum Cbor {
    Int(i128),
    Bytes(Vec<u8>),
    Text(String),
    Array(Vec<Cbor>),
    Map(Vec<(Cbor, Cbor)>),
    Bool(bool),
    Null,
}

impl Cbor {
    /// A map's value for an integer key (COSE keys).
    pub fn get_int(&self, key: i128) -> Option<&Cbor> {
        match self {
            Cbor::Map(m) => m.iter().find(|(k, _)| *k == Cbor::Int(key)).map(|(_, v)| v),
            _ => None,
        }
    }
    /// A map's value for a text key (the attestation object).
    pub fn get_text(&self, key: &str) -> Option<&Cbor> {
        match self {
            Cbor::Map(m) => m.iter().find(|(k, _)| matches!(k, Cbor::Text(t) if t == key)).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn int(&self) -> Option<i128> {
        match self {
            Cbor::Int(n) => Some(*n),
            _ => None,
        }
    }
    pub fn bytes(&self) -> Option<&[u8]> {
        match self {
            Cbor::Bytes(b) => Some(b),
            _ => None,
        }
    }
    pub fn text(&self) -> Option<&str> {
        match self {
            Cbor::Text(t) => Some(t),
            _ => None,
        }
    }
}

const MAX_DEPTH: usize = 16;

/// Decodes one item from the front of `data`; returns it and how many bytes it used.
pub fn decode_first(data: &[u8]) -> Result<(Cbor, usize), String> {
    let mut pos = 0;
    let v = item(data, &mut pos, 0)?;
    Ok((v, pos))
}

/// Decodes exactly one item: trailing bytes are an error.
pub fn decode(data: &[u8]) -> Result<Cbor, String> {
    let (v, used) = decode_first(data)?;
    if used != data.len() {
        return Err("cbor: trailing bytes".into());
    }
    Ok(v)
}

fn take<'a>(data: &'a [u8], pos: &mut usize, n: usize) -> Result<&'a [u8], String> {
    let end = pos.checked_add(n).ok_or("cbor: length overflow")?;
    let s = data.get(*pos..end).ok_or("cbor: truncated")?;
    *pos = end;
    Ok(s)
}

fn arg(data: &[u8], pos: &mut usize, info: u8) -> Result<u64, String> {
    Ok(match info {
        0..=23 => info as u64,
        24 => take(data, pos, 1)?[0] as u64,
        25 => u16::from_be_bytes(take(data, pos, 2)?.try_into().unwrap()) as u64,
        26 => u32::from_be_bytes(take(data, pos, 4)?.try_into().unwrap()) as u64,
        27 => u64::from_be_bytes(take(data, pos, 8)?.try_into().unwrap()),
        _ => return Err("cbor: indefinite or reserved length".into()),
    })
}

fn item(data: &[u8], pos: &mut usize, depth: usize) -> Result<Cbor, String> {
    if depth > MAX_DEPTH {
        return Err("cbor: too deep".into());
    }
    let first = *data.get(*pos).ok_or("cbor: truncated")?;
    *pos += 1;
    let major = first >> 5;
    let info = first & 0x1f;
    match major {
        0 => Ok(Cbor::Int(arg(data, pos, info)? as i128)),
        1 => Ok(Cbor::Int(-1 - arg(data, pos, info)? as i128)),
        2 => {
            let n = arg(data, pos, info)? as usize;
            Ok(Cbor::Bytes(take(data, pos, n)?.to_vec()))
        }
        3 => {
            let n = arg(data, pos, info)? as usize;
            let s = take(data, pos, n)?;
            Ok(Cbor::Text(String::from_utf8(s.to_vec()).map_err(|_| "cbor: bad utf-8")?))
        }
        4 => {
            let n = arg(data, pos, info)? as usize;
            // Each element takes at least one byte: more than what is left cannot be real.
            if n > data.len().saturating_sub(*pos) {
                return Err("cbor: array too long".into());
            }
            let mut v = Vec::with_capacity(n);
            for _ in 0..n {
                v.push(item(data, pos, depth + 1)?);
            }
            Ok(Cbor::Array(v))
        }
        5 => {
            let n = arg(data, pos, info)? as usize;
            // Each entry takes at least two bytes.
            if n > data.len().saturating_sub(*pos) / 2 {
                return Err("cbor: map too long".into());
            }
            let mut v = Vec::with_capacity(n);
            for _ in 0..n {
                let k = item(data, pos, depth + 1)?;
                let val = item(data, pos, depth + 1)?;
                v.push((k, val));
            }
            Ok(Cbor::Map(v))
        }
        7 => match info {
            20 => Ok(Cbor::Bool(false)),
            21 => Ok(Cbor::Bool(true)),
            22 | 23 => Ok(Cbor::Null),
            _ => Err("cbor: unsupported simple value".into()),
        },
        _ => Err("cbor: tags are not supported".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_a_cose_es256_key_shape() {
        // {1: 2, 3: -7, -1: 1, -2: h'01', -3: h'02'}
        let bytes = [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x41, 0x01, 0x22, 0x41, 0x02];
        let v = decode(&bytes).unwrap();
        assert_eq!(v.get_int(1).and_then(Cbor::int), Some(2));
        assert_eq!(v.get_int(3).and_then(Cbor::int), Some(-7));
        assert_eq!(v.get_int(-2).and_then(Cbor::bytes), Some(&[1u8][..]));
    }

    #[test]
    fn refuses_truncated_and_trailing() {
        assert!(decode(&[0x42, 0x01]).is_err());
        assert!(decode(&[0x01, 0x02]).is_err());
        let (v, used) = decode_first(&[0x01, 0x02]).unwrap();
        assert_eq!((v, used), (Cbor::Int(1), 1));
    }
}

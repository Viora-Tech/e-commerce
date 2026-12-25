//! Secrets at rest, the read side of packages/core/src/secrets.ts: AES-256-GCM with the key
//! sha256(passphrase), blobs `v1.<iv>.<tag>.<ct>` or `v2.<keyId>.<iv>.<tag>.<ct>` (base64url,
//! keyId = first 8 hex of sha256(key)). Keys: `SETTINGS_SECRET`, then `SETTINGS_SECRET_PREVIOUS`
//! (comma list). `encrypt` writes a `v2` blob with the current key (`encryptSecret`).

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use sha2::{Digest, Sha256};

fn derive(secret: &str) -> [u8; 32] {
    Sha256::digest(secret.as_bytes()).into()
}

pub fn key_id(secret: &str) -> String {
    hex::encode(derive(secret))[..8].to_string()
}

pub fn is_encrypted(v: &str) -> bool {
    v.starts_with("v1.") || v.starts_with("v2.")
}

/// The keyring from env, as `decryptSecret` builds it: `SETTINGS_SECRET` as given, then each
/// key in `SETTINGS_SECRET_PREVIOUS` (comma list, trimmed), no repeats.
pub fn keyring_from_env() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Ok(c) = std::env::var("SETTINGS_SECRET") {
        out.push(c);
    }
    if let Ok(p) = std::env::var("SETTINGS_SECRET_PREVIOUS") {
        for s in p.split(',').map(str::trim).filter(|s| !s.is_empty()) {
            if !out.iter().any(|x| x == s) {
                out.push(s.to_string());
            }
        }
    }
    out
}

fn b64(s: &str) -> anyhow::Result<Vec<u8>> {
    // Node's base64url decoder also accepts padding; strip it first.
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(s.trim_end_matches('='))?)
}

fn open(secret: &str, iv: &str, tag: &str, ct: &str) -> anyhow::Result<String> {
    let cipher = Aes256Gcm::new_from_slice(&derive(secret)).map_err(|_| anyhow::anyhow!("bad key"))?;
    let iv = b64(iv)?;
    if iv.len() != 12 {
        anyhow::bail!("unsupported iv length");
    }
    let mut msg = b64(ct)?;
    msg.extend_from_slice(&b64(tag)?);
    let plain = cipher.decrypt(Nonce::from_slice(&iv), Payload { msg: &msg, aad: b"" }).map_err(|_| anyhow::anyhow!("Unsupported state or unable to authenticate data"))?;
    Ok(String::from_utf8_lossy(&plain).into_owned())
}

/// `encryptSecret(plain, secret)`: `v2.<keyId>.<iv>.<tag>.<ct>`, a fresh random 12-byte iv.
pub fn encrypt(plain: &str, secret: &str) -> anyhow::Result<String> {
    use aes_gcm::aead::{AeadCore, OsRng};
    let cipher = Aes256Gcm::new_from_slice(&derive(secret)).map_err(|_| anyhow::anyhow!("bad key"))?;
    let iv = Aes256Gcm::generate_nonce(&mut OsRng);
    let mut out = cipher.encrypt(&iv, Payload { msg: plain.as_bytes(), aad: b"" }).map_err(|_| anyhow::anyhow!("encrypt failed"))?;
    let tag = out.split_off(out.len() - 16);
    let e = |b: &[u8]| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b);
    Ok(format!("v2.{}.{}.{}.{}", key_id(secret), e(&iv), e(&tag), e(&out)))
}

/// `decryptSecret(blob, keyring[0], keyring[1..])`.
pub fn decrypt(blob: &str, keyring: &[String]) -> anyhow::Result<String> {
    let parts: Vec<&str> = blob.split('.').collect();
    match parts.first().copied() {
        Some("v2") => {
            let (Some(kid), Some(iv), Some(tag), Some(ct)) = (parts.get(1), parts.get(2), parts.get(3), parts.get(4)) else {
                anyhow::bail!("unrecognised secret format")
            };
            if kid.is_empty() || iv.is_empty() || tag.is_empty() || ct.is_empty() {
                anyhow::bail!("unrecognised secret format");
            }
            if let Some(k) = keyring.iter().find(|k| key_id(k) == *kid) {
                return open(k, iv, tag, ct);
            }
            for k in keyring {
                if let Ok(p) = open(k, iv, tag, ct) {
                    return Ok(p);
                }
            }
            anyhow::bail!("unable to decrypt: no matching key in keyring")
        }
        Some("v1") => {
            let (Some(iv), Some(tag), Some(ct)) = (parts.get(1), parts.get(2), parts.get(3)) else { anyhow::bail!("unrecognised secret format") };
            if iv.is_empty() || tag.is_empty() || ct.is_empty() {
                anyhow::bail!("unrecognised secret format");
            }
            for k in keyring {
                if let Ok(p) = open(k, iv, tag, ct) {
                    return Ok(p);
                }
            }
            anyhow::bail!("unable to decrypt: no matching key in keyring")
        }
        _ => anyhow::bail!("unrecognised secret format"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let k = vec!["k".repeat(32)];
        let blob = encrypt("{\"a\":1}", &k[0]).unwrap();
        assert!(blob.starts_with(&format!("v2.{}.", key_id(&k[0]))));
        assert_eq!(decrypt(&blob, &k).unwrap(), "{\"a\":1}");
    }

    #[test]
    fn opens_a_ts_blob() {
        // encryptSecret(.., 'x'.repeat(32)) from packages/core/src/secrets.ts.
        let ring = vec!["old".to_string(), "x".repeat(32)];
        assert_eq!(key_id(&ring[1]), "c62e4615");
        assert_eq!(decrypt("v2.c62e4615.8EWqROmN4nYapXhk.LrJoHkmVRXgijkTKw3ykNw.k1JZUIk", &ring).unwrap(), "hello");
        assert_eq!(decrypt("v2.c62e4615.ISKWum4t7VkMHeGo.v3rNCKdk9vkmf9rF0AqJ4Q.ufG95WiJrQ", &ring).unwrap(), "h\u{e9} \u{2713}");
        assert!(decrypt("v2.c62e4615.8EWqROmN4nYapXhk.LrJoHkmVRXgijkTKw3ykNw.k1JZUIk", &["nope".to_string()]).is_err());
        assert!(decrypt("v3.x", &["k".into()]).is_err());
    }
}

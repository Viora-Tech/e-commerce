//! Secrets at rest, as `packages/core/src/secrets.ts` `decryptSecret`: AES-256-GCM, key =
//! sha256(passphrase), blobs `v1.<iv>.<tag>.<ct>` (no key id: every key in the ring is tried) or
//! `v2.<keyId>.<iv>.<tag>.<ct>` (`keyId` = first 8 hex of sha256(key): the matching key first,
//! then every key). Parts are base64url. The ring is `SETTINGS_SECRET`, then the caller's
//! previous keys, then `SETTINGS_SECRET_PREVIOUS` (comma-separated), deduplicated in that order.
//! Decrypt only: Rust never writes settings.
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};

fn derive_key(secret: &str) -> [u8; 32] {
    Sha256::digest(secret.as_bytes()).into()
}

/// First 8 hex characters of the derived key, as TS
/// `keyId` (`deriveKey(secret).toString('hex').slice(0, 8)`).
pub fn key_id(secret: &str) -> String {
    derive_key(secret).iter().take(4).map(|b| format!("{b:02x}")).collect()
}

/// Node's `Buffer.from(s, 'base64url')`: lenient (padding and `+/` accepted, junk skipped).
fn b64url(s: &str) -> Vec<u8> {
    let clean: String = s
        .chars()
        .filter_map(|c| match c {
            '+' => Some('-'),
            '/' => Some('_'),
            'A'..='Z' | 'a'..='z' | '0'..='9' | '-' | '_' => Some(c),
            _ => None,
        })
        .collect();
    // A dangling single char is dropped by Node; trim to a decodable length.
    let usable = if clean.len() % 4 == 1 { &clean[..clean.len() - 1] } else { &clean[..] };
    URL_SAFE_NO_PAD.decode(usable).unwrap_or_default()
}

fn gcm_decrypt(secret: &str, iv: &str, tag: &str, ct: &str) -> Option<String> {
    let key = derive_key(secret);
    let iv = b64url(iv);
    let tag = b64url(tag);
    // Node accepts other IV lengths; the TS encryptor always writes 12 bytes, so others fail.
    if iv.len() != 12 || tag.len() != 16 {
        return None;
    }
    let mut msg = b64url(ct);
    msg.extend_from_slice(&tag);
    let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
    let plain = cipher.decrypt(Nonce::from_slice(&iv), Payload { msg: &msg, aad: b"" }).ok()?;
    // `toString('utf8')`: invalid bytes become U+FFFD.
    Some(String::from_utf8_lossy(&plain).into_owned())
}

/// `SETTINGS_SECRET_PREVIOUS`, split and trimmed (`parsePreviousSecrets`).
pub fn previous_from_env() -> Vec<String> {
    std::env::var("SETTINGS_SECRET_PREVIOUS")
        .ok()
        .map(|raw| raw.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
        .unwrap_or_default()
}

fn nonempty<'a>(p: Option<&&'a str>) -> Option<&'a str> {
    p.filter(|s| !s.is_empty()).copied()
}

pub fn is_encrypted(v: &str) -> bool {
    v.starts_with("v1.") || v.starts_with("v2.")
}

/// `decryptSecret`; Err with the TS message when no key opens it.
pub fn decrypt(blob: &str, secret: &str, previous: &[String]) -> Result<String, String> {
    let parts: Vec<&str> = blob.split('.').collect();
    let mut ring: Vec<String> = Vec::new();
    for s in std::iter::once(secret.to_string()).chain(previous.iter().cloned()).chain(previous_from_env()) {
        if !ring.contains(&s) {
            ring.push(s);
        }
    }
    match parts.first().copied() {
        Some("v2") => {
            let (Some(kid), Some(iv), Some(tag), Some(ct)) =
                (nonempty(parts.get(1)), nonempty(parts.get(2)), nonempty(parts.get(3)), nonempty(parts.get(4)))
            else {
                return Err("unrecognised secret format".into());
            };
            if let Some(m) = ring.iter().find(|s| key_id(s) == kid) {
                // TS: the matching key's failure throws (no fallback to the others).
                return gcm_decrypt(m, iv, tag, ct).ok_or_else(|| "Unsupported state or unable to authenticate data".into());
            }
            ring.iter().find_map(|s| gcm_decrypt(s, iv, tag, ct)).ok_or_else(|| "unable to decrypt: no matching key in keyring".into())
        }
        Some("v1") => {
            let (Some(iv), Some(tag), Some(ct)) = (nonempty(parts.get(1)), nonempty(parts.get(2)), nonempty(parts.get(3))) else {
                return Err("unrecognised secret format".into());
            };
            ring.iter().find_map(|s| gcm_decrypt(s, iv, tag, ct)).ok_or_else(|| "unable to decrypt: no matching key in keyring".into())
        }
        _ => Err("unrecognised secret format".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Blobs written by the TS `encryptSecret` (tools/actions_parity/gen_webhooks.ts).
    #[test]
    fn decrypts_ts_blobs() {
        let raw = include_str!("../../../tools/actions_parity/secret-cases.json");
        let cases: Vec<serde_json::Value> = serde_json::from_str(raw).unwrap();
        assert!(cases.len() >= 4);
        for c in &cases {
            let prev: Vec<String> =
                c["previous"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect();
            let got = decrypt(c["blob"].as_str().unwrap(), c["secret"].as_str().unwrap(), &prev).ok();
            assert_eq!(got.as_deref(), c["plain"].as_str(), "{}", c["label"]);
        }
    }

    #[test]
    fn key_id_shape() {
        assert_eq!(key_id("x").len(), 8);
    }
}

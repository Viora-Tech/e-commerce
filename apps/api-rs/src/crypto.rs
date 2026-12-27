//! Stored secrets, like `packages/core/src/secrets.ts` and `customers/phone-crypto.ts`:
//! AES-256-GCM blobs `v1.<iv>.<tag>.<ct>` / `v2.<keyId>.<iv>.<tag>.<ct>` (base64url), the key
//! sha256(SETTINGS_SECRET), rotation keys from `SETTINGS_SECRET_PREVIOUS`; and the phone blind
//! index HMAC-SHA256(secret, digits) in hex. Keys come from the environment api-rs is started
//! with (the same values as the admin's); never logged.
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

#[derive(Clone, Default)]
pub struct Keyring {
    /// `SETTINGS_SECRET`; None: nothing that needs it is answered (fallback to TS).
    pub current: Option<String>,
    /// `SETTINGS_SECRET_PREVIOUS`, split on commas, trimmed, empties dropped.
    pub previous: Vec<String>,
}

impl Keyring {
    pub fn from_env() -> Keyring {
        let current = std::env::var("SETTINGS_SECRET").ok().filter(|s| !s.is_empty());
        let previous = std::env::var("SETTINGS_SECRET_PREVIOUS")
            .unwrap_or_default()
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        Keyring { current, previous }
    }

    /// The candidates `decryptSecret` tries: current, then previous, no repeats.
    fn candidates(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        for s in self.current.iter().chain(self.previous.iter()) {
            if !out.contains(&s.as_str()) {
                out.push(s);
            }
        }
        out
    }
}

fn derive_key(secret: &str) -> [u8; 32] {
    Sha256::digest(secret.as_bytes()).into()
}

/// First 8 hex characters of sha256(key).
pub fn key_id(secret: &str) -> String {
    // `deriveKey(secret).toString('hex').slice(0, 8)`.
    hex(&derive_key(secret))[..8].to_string()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Node's `Buffer.from(s, 'base64url')`: lenient, stops at the first character that is not
/// base64/base64url (padding included).
fn b64url(s: &str) -> Vec<u8> {
    let clean: String = s
        .chars()
        .map(|c| match c {
            '+' => '-',
            '/' => '_',
            c => c,
        })
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let trimmed = if clean.len() % 4 == 1 { &clean[..clean.len() - 1] } else { &clean[..] };
    base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(trimmed).unwrap_or_default()
}

/// What one AES-GCM attempt gave: the text, a failed tag (try the next key), or a shape this
/// copy does not repeat (an IV or tag length other than 12 / 16 bytes: TS decides).
enum Try {
    Ok(String),
    Fail,
    Unsure,
}

fn gcm(secret: &str, iv: &str, tag: &str, ct: &str) -> Try {
    let (iv, tag, mut ct) = (b64url(iv), b64url(tag), b64url(ct));
    if iv.len() != 12 || tag.len() != 16 {
        return Try::Unsure;
    }
    let cipher = Aes256Gcm::new_from_slice(&derive_key(secret)).expect("32-byte key");
    ct.extend_from_slice(&tag);
    match cipher.decrypt(Nonce::from_slice(&iv), Payload { msg: &ct, aad: &[] }) {
        Ok(p) => Try::Ok(String::from_utf8_lossy(&p).into_owned()),
        Err(_) => Try::Fail,
    }
}

/// `decryptSecret`: Ok(Some(text)), Ok(None) when it would throw, Err when only TS can tell.
pub fn decrypt_secret(blob: &str, ring: &Keyring) -> Result<Option<String>, &'static str> {
    let parts: Vec<&str> = blob.split('.').collect();
    let cands = ring.candidates();
    let attempt = |s: &str, iv: &str, tag: &str, ct: &str| gcm(s, iv, tag, ct);
    match parts.first().copied() {
        Some("v2") => {
            let (Some(kid), Some(iv), Some(tag), Some(ct)) =
                (parts.get(1), parts.get(2), parts.get(3), parts.get(4))
            else {
                return Ok(None);
            };
            if kid.is_empty() || iv.is_empty() || tag.is_empty() || ct.is_empty() {
                return Ok(None);
            }
            if let Some(m) = cands.iter().find(|s| key_id(s) == *kid) {
                // TS does not try the others once the key id matched: a bad tag throws.
                return match attempt(m, iv, tag, ct) {
                    Try::Ok(t) => Ok(Some(t)),
                    Try::Fail => Ok(None),
                    Try::Unsure => Err("secret shape"),
                };
            }
            for s in &cands {
                match attempt(s, iv, tag, ct) {
                    Try::Ok(t) => return Ok(Some(t)),
                    Try::Fail => {}
                    Try::Unsure => return Err("secret shape"),
                }
            }
            Ok(None)
        }
        Some("v1") => {
            let (Some(iv), Some(tag), Some(ct)) = (parts.get(1), parts.get(2), parts.get(3)) else {
                return Ok(None);
            };
            if iv.is_empty() || tag.is_empty() || ct.is_empty() {
                return Ok(None);
            }
            for s in &cands {
                match attempt(s, iv, tag, ct) {
                    Try::Ok(t) => return Ok(Some(t)),
                    Try::Fail => {}
                    Try::Unsure => return Err("secret shape"),
                }
            }
            Ok(None)
        }
        _ => Ok(None),
    }
}

/// `decryptCustomerPhone(value, settingsSecret())`: plaintext passes through, a blob that does
/// not decrypt is null.
pub fn decrypt_phone(value: Option<String>, ring: &Keyring) -> Result<Option<String>, &'static str> {
    match value {
        None => Ok(None),
        Some(v) if v.is_empty() => Ok(Some(v)),
        Some(v) if !(v.starts_with("v1.") || v.starts_with("v2.")) => Ok(Some(v)),
        Some(v) => decrypt_secret(&v, ring),
    }
}

/// `normalisePhoneDigits`: ASCII digits only.
pub fn phone_digits(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_digit()).collect()
}

/// `phoneBlindIndex(digits, secret)`.
pub fn phone_blind_index(phone: &str, secret: &str) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(phone_digits(phone).as_bytes());
    hex(&mac.finalize().into_bytes())
}

/// `encryptSecret(plain, secret)`: the `v2` blob under the current key, a fresh 12-byte IV.
pub fn encrypt_secret(plain: &str, secret: &str) -> String {
    use aes_gcm::aead::AeadCore;
    let cipher = Aes256Gcm::new_from_slice(&derive_key(secret)).expect("32-byte key");
    let nonce = Aes256Gcm::generate_nonce(&mut aes_gcm::aead::OsRng);
    let out = cipher.encrypt(&nonce, plain.as_bytes()).expect("aes-gcm encrypt");
    let (ct, tag) = out.split_at(out.len() - 16);
    let e = |b: &[u8]| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b);
    format!("v2.{}.{}.{}.{}", key_id(secret), e(&nonce), e(tag), e(ct))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn enc(plain: &str, secret: &str, v1: bool) -> String {
        use aes_gcm::aead::AeadCore;
        let cipher = Aes256Gcm::new_from_slice(&derive_key(secret)).unwrap();
        let nonce = Aes256Gcm::generate_nonce(&mut aes_gcm::aead::OsRng);
        let out = cipher.encrypt(&nonce, plain.as_bytes()).unwrap();
        let (ct, tag) = out.split_at(out.len() - 16);
        let e = |b: &[u8]| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b);
        if v1 {
            format!("v1.{}.{}.{}", e(&nonce), e(tag), e(ct))
        } else {
            format!("v2.{}.{}.{}.{}", key_id(secret), e(&nonce), e(tag), e(ct))
        }
    }

    #[test]
    fn decrypts_like_ts() {
        let ring = Keyring { current: Some("new".into()), previous: vec!["old".into()] };
        assert_eq!(decrypt_phone(Some(enc("98765", "new", false)), &ring), Ok(Some("98765".into())));
        assert_eq!(decrypt_phone(Some(enc("98765", "old", false)), &ring), Ok(Some("98765".into())));
        assert_eq!(decrypt_phone(Some(enc("98765", "old", true)), &ring), Ok(Some("98765".into())));
        assert_eq!(decrypt_phone(Some(enc("98765", "other", false)), &ring), Ok(None));
        assert_eq!(decrypt_phone(Some("+91 98".into()), &ring), Ok(Some("+91 98".into())));
        assert_eq!(decrypt_phone(Some("v2.x".into()), &ring), Ok(None));
        assert_eq!(phone_digits("+91 98765-43210"), "919876543210");
        assert_eq!(key_id("x").len(), 8);
        let ring1 = Keyring { current: Some("k".into()), previous: vec![] };
        assert_eq!(decrypt_phone(Some(encrypt_secret("9876543210", "k")), &ring1), Ok(Some("9876543210".into())));
    }
}

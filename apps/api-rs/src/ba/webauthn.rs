//! WebAuthn checks as `@simplewebauthn/server` 13.3.3 makes them (`verifyRegistrationResponse`,
//! `verifyAuthenticationResponse`), which `@better-auth/passkey` and our step-up call. Signatures
//! with `ring`: ES256 (P-256), RS256 (RSA PKCS#1 v1.5) and EdDSA (Ed25519), the three algorithms
//! the register options offer.
//!
//! Each ceremony is split in two: `parse_*` reads the browser's answer without touching the
//! database (anything we cannot judge, such as an attestation format other than `none`, is a
//! fallback before any write), and `verify_*` checks it against the stored challenge.
use base64::Engine;
use ring::signature;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use super::cbor::{self, Cbor};

/// `isoBase64URL.isBase64URL`: URL-safe alphabet, optional `=` padding.
fn is_b64url(s: &str) -> bool {
    let body = s.trim_end_matches('=');
    s.len() - body.len() <= 2 && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `isoBase64URL.toBuffer`.
pub fn b64url(s: &str) -> Option<Vec<u8>> {
    if !is_b64url(s) {
        return None;
    }
    base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(s.trim_end_matches('=')).ok()
}

pub fn b64url_encode(b: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

/// `clientDataJSON`, decoded.
pub struct ClientData {
    pub raw: Vec<u8>,
    pub kind: Option<String>,
    pub challenge: Option<String>,
    pub origin: Option<String>,
    /// None: fine (absent or a good status); Some(why): simplewebauthn throws.
    pub token_binding_error: Option<String>,
}

fn client_data(b64: &str, statuses: &[&str]) -> Result<ClientData, String> {
    let raw = b64url(b64).ok_or("clientDataJSON is not base64url")?;
    let v: Value = serde_json::from_slice(&raw).map_err(|_| "clientDataJSON is not JSON")?;
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_string);
    let token_binding_error = match v.get("tokenBinding") {
        None | Some(Value::Null) | Some(Value::Bool(false)) => None,
        Some(Value::Object(o)) => match o.get("status").and_then(|x| x.as_str()) {
            Some(st) if statuses.contains(&st) => None,
            _ => Some("unexpected tokenBinding status".into()),
        },
        Some(Value::String(s)) if s.is_empty() => None,
        Some(Value::Number(n)) if n.as_f64() == Some(0.0) => None,
        Some(_) => Some("tokenBinding was not an object".into()),
    };
    Ok(ClientData { kind: s("type"), challenge: s("challenge"), origin: s("origin"), token_binding_error, raw })
}

/// `parseAuthenticatorData`.
pub struct AuthData {
    pub raw: Vec<u8>,
    pub rp_id_hash: [u8; 32],
    pub up: bool,
    pub uv: bool,
    pub be: bool,
    pub bs: bool,
    pub counter: u32,
    pub aaguid: Option<[u8; 16]>,
    pub credential_id: Option<Vec<u8>>,
    /// The COSE key exactly as the authenticator sent it (what the passkey row stores).
    pub public_key: Option<Vec<u8>>,
}

fn auth_data(raw: &[u8]) -> Result<AuthData, String> {
    if raw.len() < 37 {
        return Err("authenticator data is too short".into());
    }
    let mut rp_id_hash = [0u8; 32];
    rp_id_hash.copy_from_slice(&raw[..32]);
    let flags = raw[32];
    let counter = u32::from_be_bytes(raw[33..37].try_into().unwrap());
    let mut pos = 37;
    let (mut aaguid, mut credential_id, mut public_key) = (None, None, None);
    if flags & 0x40 != 0 {
        let a: [u8; 16] = raw.get(pos..pos + 16).ok_or("truncated aaguid")?.try_into().unwrap();
        pos += 16;
        let len = u16::from_be_bytes(raw.get(pos..pos + 2).ok_or("truncated credential id length")?.try_into().unwrap()) as usize;
        pos += 2;
        let id = raw.get(pos..pos + len).ok_or("truncated credential id")?.to_vec();
        pos += len;
        let (_, used) = cbor::decode_first(&raw[pos..])?;
        public_key = Some(raw[pos..pos + used].to_vec());
        pos += used;
        aaguid = Some(a);
        credential_id = Some(id);
    }
    if flags & 0x80 != 0 {
        let (_, used) = cbor::decode_first(raw.get(pos..).unwrap_or(&[]))?;
        pos += used;
    }
    if pos != raw.len() {
        return Err("leftover bytes after authenticator data".into());
    }
    Ok(AuthData {
        raw: raw.to_vec(),
        rp_id_hash,
        up: flags & 0x01 != 0,
        uv: flags & 0x04 != 0,
        be: flags & 0x08 != 0,
        bs: flags & 0x10 != 0,
        counter,
        aaguid,
        credential_id,
        public_key,
    })
}

/// `parseBackupFlags`: (deviceType, backedUp).
fn backup_flags(a: &AuthData) -> Result<(&'static str, bool), String> {
    if !a.be && a.bs {
        return Err("single-device credential claimed a backup".into());
    }
    Ok((if a.be { "multiDevice" } else { "singleDevice" }, a.bs))
}

/// Equal bytes, compared without an early exit.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn rp_hash_ok(a: &AuthData, rp_id: &str) -> bool {
    let want = Sha256::digest(rp_id.as_bytes());
    ct_eq(&a.rp_id_hash, &want)
}

/// The COSE algorithm of a key, if it is one we can verify (`-7`, `-8`, `-257`).
pub fn cose_alg(cose: &[u8]) -> Option<i128> {
    let k = cbor::decode(cose).ok()?;
    let alg = k.get_int(3)?.int()?;
    matches!(alg, -7 | -8 | -257).then_some(alg)
}

/// `verifySignature` for a COSE public key.
fn verify_signature(cose: &[u8], data: &[u8], sig: &[u8]) -> Result<bool, String> {
    let k = cbor::decode(cose)?;
    let kty = k.get_int(1).and_then(Cbor::int).ok_or("COSE key without kty")?;
    let alg = k.get_int(3).and_then(Cbor::int).ok_or("COSE key without alg")?;
    match (kty, alg) {
        (2, -7) => {
            if k.get_int(-1).and_then(Cbor::int) != Some(1) {
                return Err("EC2 key is not P-256".into());
            }
            let x = k.get_int(-2).and_then(Cbor::bytes).ok_or("EC2 key without x")?;
            let y = k.get_int(-3).and_then(Cbor::bytes).ok_or("EC2 key without y")?;
            if x.len() != 32 || y.len() != 32 {
                return Err("EC2 key coordinates are not 32 bytes".into());
            }
            let mut point = Vec::with_capacity(65);
            point.push(4);
            point.extend_from_slice(x);
            point.extend_from_slice(y);
            Ok(signature::UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_ASN1, point).verify(data, sig).is_ok())
        }
        (3, -257) => {
            let n = k.get_int(-1).and_then(Cbor::bytes).ok_or("RSA key without n")?;
            let e = k.get_int(-2).and_then(Cbor::bytes).ok_or("RSA key without e")?;
            let key = signature::RsaPublicKeyComponents { n, e };
            Ok(key.verify(&signature::RSA_PKCS1_2048_8192_SHA256, data, sig).is_ok())
        }
        (1, -8) => {
            if k.get_int(-1).and_then(Cbor::int) != Some(6) {
                return Err("OKP key is not Ed25519".into());
            }
            let x = k.get_int(-2).and_then(Cbor::bytes).ok_or("OKP key without x")?;
            Ok(signature::UnparsedPublicKey::new(&signature::ED25519, x).verify(data, sig).is_ok())
        }
        _ => Err("unsupported COSE key".into()),
    }
}

fn id_checks(resp: &Map<String, Value>) -> Result<String, String> {
    let id = resp.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).ok_or("missing credential id")?;
    if resp.get("rawId").and_then(|v| v.as_str()) != Some(id) {
        return Err("credential id was not base64url-encoded".into());
    }
    if resp.get("type").and_then(|v| v.as_str()) != Some("public-key") {
        return Err("unexpected credential type".into());
    }
    Ok(id.to_string())
}

fn client_checks(cd: &ClientData, kind: &str, challenge: &str, origin: &str) -> Result<(), String> {
    if cd.kind.as_deref() != Some(kind) {
        return Err("unexpected response type".into());
    }
    if cd.challenge.as_deref() != Some(challenge) {
        return Err("unexpected challenge".into());
    }
    if cd.origin.as_deref() != Some(origin) {
        return Err("unexpected origin".into());
    }
    Ok(())
}

// ---- registration ----

/// A registration answer, read but not yet checked.
pub struct Registration {
    client: ClientData,
    auth: AuthData,
    /// `response.response.transports`, joined with commas (`""` when absent).
    pub transports: String,
}

/// The parts of `verifyRegistrationResponse` that need no challenge. Err(reason): hand the
/// request to TS (it will fail it, or verify a format we do not).
pub fn parse_registration(resp: &Value) -> Result<Registration, String> {
    let o = resp.as_object().ok_or("response is not an object")?;
    id_checks(o)?;
    let inner = o.get("response").and_then(|v| v.as_object()).ok_or("no response.response")?;
    let cd = client_data(inner.get("clientDataJSON").and_then(|v| v.as_str()).ok_or("no clientDataJSON")?, &["present", "supported", "not-supported"])?;
    let att = b64url(inner.get("attestationObject").and_then(|v| v.as_str()).ok_or("no attestationObject")?).ok_or("attestationObject is not base64url")?;
    let att = cbor::decode(&att)?;
    if att.get_text("fmt").and_then(Cbor::text) != Some("none") {
        return Err("attestation format is not none".into());
    }
    match att.get_text("attStmt") {
        Some(Cbor::Map(m)) if m.is_empty() => {}
        _ => return Err("none attestation with a statement".into()),
    }
    let auth = auth_data(att.get_text("authData").and_then(Cbor::bytes).ok_or("no authData")?)?;
    let key = auth.public_key.as_deref().ok_or("no public key")?;
    if cose_alg(key).is_none() {
        return Err("public key algorithm not handled here".into());
    }
    let transports = match inner.get("transports") {
        None | Some(Value::Null) => String::new(),
        Some(Value::Array(a)) => {
            let parts: Option<Vec<&str>> = a.iter().map(|t| t.as_str()).collect();
            parts.ok_or("transports are not strings")?.join(",")
        }
        Some(_) => return Err("transports is not a list".into()),
    };
    Ok(Registration { client: cd, auth, transports })
}

/// The credential to keep, after `verify_registration`.
pub struct NewCredential {
    pub credential_id: String,
    pub public_key: Vec<u8>,
    pub counter: u32,
    pub device_type: &'static str,
    pub backed_up: bool,
    pub aaguid: String,
}

fn aaguid_string(a: &[u8; 16]) -> String {
    let h: String = a.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

/// The rest of `verifyRegistrationResponse` (user presence required, verification not).
pub fn verify_registration(r: &Registration, challenge: &str, origin: &str, rp_id: &str) -> Result<NewCredential, String> {
    client_checks(&r.client, "webauthn.create", challenge, origin)?;
    if let Some(e) = &r.client.token_binding_error {
        return Err(e.clone());
    }
    if !rp_hash_ok(&r.auth, rp_id) {
        return Err("unexpected RP ID hash".into());
    }
    if !r.auth.up {
        return Err("user not present".into());
    }
    let id = r.auth.credential_id.as_ref().ok_or("no credential id")?;
    let key = r.auth.public_key.as_ref().ok_or("no public key")?;
    let aaguid = r.auth.aaguid.as_ref().ok_or("no aaguid")?;
    let (device_type, backed_up) = backup_flags(&r.auth)?;
    Ok(NewCredential {
        credential_id: b64url_encode(id),
        public_key: key.clone(),
        counter: r.auth.counter,
        device_type,
        backed_up,
        aaguid: aaguid_string(aaguid),
    })
}

// ---- authentication ----

pub struct Assertion {
    pub id: String,
    client: ClientData,
    auth: AuthData,
    signature: Vec<u8>,
}

/// The parts of `verifyAuthenticationResponse` that need no challenge or key.
pub fn parse_assertion(resp: &Value) -> Result<Assertion, String> {
    let o = resp.as_object().ok_or("response is not an object")?;
    let id = id_checks(o)?;
    let inner = o.get("response").and_then(|v| v.as_object()).ok_or("no response.response")?;
    let cd = client_data(inner.get("clientDataJSON").and_then(|v| v.as_str()).ok_or("clientDataJSON was not a string")?, &["present", "supported", "notSupported"])?;
    let ad = inner.get("authenticatorData").and_then(|v| v.as_str()).ok_or("authenticatorData was not a string")?;
    let sig = inner.get("signature").and_then(|v| v.as_str()).ok_or("signature was not a string")?;
    match inner.get("userHandle") {
        None | Some(Value::Null) | Some(Value::String(_)) => {}
        Some(Value::Bool(false)) => {}
        Some(_) => return Err("userHandle was not a string".into()),
    }
    let auth = auth_data(&b64url(ad).ok_or("authenticatorData was not base64url")?)?;
    let signature = b64url(sig).ok_or("signature was not base64url")?;
    Ok(Assertion { id, client: cd, auth, signature })
}

/// The rest of `verifyAuthenticationResponse`; Ok(new counter) when the signature is good.
pub fn verify_assertion(a: &Assertion, challenge: &str, origin: &str, rp_id: &str, public_key: &[u8], stored_counter: i64, require_uv: bool) -> Result<u32, String> {
    client_checks(&a.client, "webauthn.get", challenge, origin)?;
    if let Some(e) = &a.client.token_binding_error {
        return Err(e.clone());
    }
    if !rp_hash_ok(&a.auth, rp_id) {
        return Err("unexpected RP ID hash".into());
    }
    if !a.auth.up {
        return Err("user not present".into());
    }
    if require_uv && !a.auth.uv {
        return Err("user verification required".into());
    }
    let counter = a.auth.counter as i64;
    if (counter > 0 || stored_counter > 0) && counter <= stored_counter {
        return Err("counter went backwards".into());
    }
    backup_flags(&a.auth)?;
    let mut data = a.auth.raw.clone();
    data.extend_from_slice(&Sha256::digest(&a.client.raw));
    if verify_signature(public_key, &data, &a.signature)? {
        Ok(a.auth.counter)
    } else {
        Err("bad signature".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::rand::SystemRandom;
    use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};
    use serde_json::json;

    fn cose_es256(public: &[u8]) -> Vec<u8> {
        // {1: 2, 3: -7, -1: 1, -2: x, -3: y}
        let mut v = vec![0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 32];
        v.extend_from_slice(&public[1..33]);
        v.extend_from_slice(&[0x22, 0x58, 32]);
        v.extend_from_slice(&public[33..65]);
        v
    }

    fn auth_data_bytes(rp: &str, flags: u8, counter: u32, attested: Option<(&[u8], &[u8])>) -> Vec<u8> {
        let mut v = Sha256::digest(rp.as_bytes()).to_vec();
        v.push(flags);
        v.extend_from_slice(&counter.to_be_bytes());
        if let Some((id, key)) = attested {
            v.extend_from_slice(&[0u8; 16]);
            v.extend_from_slice(&(id.len() as u16).to_be_bytes());
            v.extend_from_slice(id);
            v.extend_from_slice(key);
        }
        v
    }

    #[test]
    fn es256_assertion_round_trip() {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref(), &rng).unwrap();
        let cose = cose_es256(pair.public_key().as_ref());
        let cd = json!({ "type": "webauthn.get", "challenge": "abc", "origin": "http://localhost:3200" }).to_string();
        let ad = auth_data_bytes("localhost", 0x05, 7, None);
        let mut signed = ad.clone();
        signed.extend_from_slice(&Sha256::digest(cd.as_bytes()));
        let sig = pair.sign(&rng, &signed).unwrap();
        let resp = json!({
            "id": "cred", "rawId": "cred", "type": "public-key",
            "response": { "clientDataJSON": b64url_encode(cd.as_bytes()), "authenticatorData": b64url_encode(&ad), "signature": b64url_encode(sig.as_ref()) }
        });
        let a = parse_assertion(&resp).unwrap();
        assert_eq!(verify_assertion(&a, "abc", "http://localhost:3200", "localhost", &cose, 3, true), Ok(7));
        assert!(verify_assertion(&a, "abd", "http://localhost:3200", "localhost", &cose, 3, true).is_err());
        assert!(verify_assertion(&a, "abc", "http://localhost:3200", "localhost", &cose, 7, true).is_err());
        assert!(verify_assertion(&a, "abc", "http://localhost:3200", "example.com", &cose, 3, true).is_err());
    }

    #[test]
    fn none_registration_parses() {
        let key = cose_es256(&[4u8; 65]);
        let ad = auth_data_bytes("localhost", 0x41 | 0x18, 0, Some((&[1, 2, 3], &key)));
        // {"fmt": "none", "attStmt": {}, "authData": bytes}
        let mut att = vec![0xa3, 0x63];
        att.extend_from_slice(b"fmt");
        att.push(0x64);
        att.extend_from_slice(b"none");
        att.push(0x67);
        att.extend_from_slice(b"attStmt");
        att.push(0xa0);
        att.push(0x68);
        att.extend_from_slice(b"authData");
        att.extend_from_slice(&[0x58, ad.len() as u8]);
        att.extend_from_slice(&ad);
        let cd = json!({ "type": "webauthn.create", "challenge": "c", "origin": "http://localhost:3200" }).to_string();
        let resp = json!({
            "id": "AQID", "rawId": "AQID", "type": "public-key",
            "response": { "clientDataJSON": b64url_encode(cd.as_bytes()), "attestationObject": b64url_encode(&att), "transports": ["internal", "hybrid"] }
        });
        let r = parse_registration(&resp).unwrap();
        assert_eq!(r.transports, "internal,hybrid");
        let c = verify_registration(&r, "c", "http://localhost:3200", "localhost").unwrap();
        assert_eq!(c.credential_id, "AQID");
        assert_eq!(c.device_type, "multiDevice");
        assert!(c.backed_up);
        assert_eq!(c.aaguid, "00000000-0000-0000-0000-000000000000");
        assert_eq!(c.public_key, key);
    }
}

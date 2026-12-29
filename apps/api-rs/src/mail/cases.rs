//! Byte-for-byte proof against the TS renderer: `tools/gen_mail_cases.ts` wrote every template
//! over several messages into `cases/<template>.json`. A case Rust answers None for (team reports)
//! counts as handed back, never as a pass.
use super::{render_email, render_whatsapp, TEMPLATES};
use serde_json::Value;

fn first_diff(a: &str, b: &str) -> String {
    let at = a.bytes().zip(b.bytes()).position(|(x, y)| x != y).unwrap_or(a.len().min(b.len()));
    let from = at.saturating_sub(120);
    let cut = |s: &str| {
        let mut lo = from.min(s.len());
        while !s.is_char_boundary(lo) {
            lo -= 1;
        }
        let mut hi = (at + 120).min(s.len());
        while !s.is_char_boundary(hi) {
            hi += 1;
        }
        s[lo..hi].to_string()
    };
    format!("at byte {at}\n  rust: {}\n  ts:   {}", cut(a), cut(b))
}

#[test]
fn every_template_matches_ts() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/src/mail/cases");
    let mut fails = vec![];
    let (mut pass, mut back) = (0, 0);
    let mut equal_templates = 0;
    for (id, _) in TEMPLATES {
        let raw = std::fs::read_to_string(format!("{dir}/{id}.json")).unwrap_or_else(|_| panic!("cases for {id}"));
        let file: Value = serde_json::from_str(&raw).unwrap();
        let mut all = true;
        for c in file["cases"].as_array().unwrap() {
            let name = c["name"].as_str().unwrap_or("");
            let data = &c["data"];
            let wa = render_whatsapp(id, data);
            if wa.as_deref() != c["whatsapp"]["text"].as_str() {
                fails.push(format!("{id}/{name} whatsapp: {:?} vs {:?}", wa, c["whatsapp"]));
                all = false;
            }
            let Some(r) = render_email(id, data) else {
                back += 1;
                all = false;
                continue;
            };
            let mut ok = true;
            for (what, got, want) in [("subject", &r.subject, &c["subject"]), ("text", &r.text, &c["text"]), ("html", &r.html, &c["html"])] {
                let want = want.as_str().unwrap_or("");
                if got != want {
                    fails.push(format!("{id}/{name} {what} {}", first_diff(got, want)));
                    ok = false;
                }
            }
            if ok {
                pass += 1;
            } else {
                all = false;
            }
        }
        if all {
            equal_templates += 1;
        }
    }
    eprintln!("mail cases: {pass} equal, {back} handed back, {} differ; {equal_templates}/{} templates fully equal", fails.len(), TEMPLATES.len());
    for f in fails.iter().take(25) {
        eprintln!("{f}\n");
    }
    assert!(fails.is_empty(), "{} mail cases differ", fails.len());
}

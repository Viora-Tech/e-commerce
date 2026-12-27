//! Honest srcsets (`packages/core/src/theme-import/srcset.ts`): rewrites each `srcset` /
//! `imagesrcset` / `data-srcset` a theme wrote so our sized copies (`…/media/…-w<width>.webp|avif`)
//! carry their real width, once each, smallest first. Runs on a section's whole rendered HTML
//! (the TS `honestSrcsets` pass in `engine.ts` `renderBounded`), not inside the engine.

use regex::Regex;
use std::collections::HashSet;
use std::sync::OnceLock;

fn sized_copy() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"/media/[^?#\s]*-w([0-9]+)\.(?:webp|avif)(?:[?#]|$)").expect("regex"))
}

fn srcset_attr() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r#"(?i)(\s(?:data-)?(?:image)?srcset\s*=\s*)("[^"]*"|'[^']*')"#).expect("regex"))
}

fn candidate() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    // JS `\S`/`\s` without the `u` flag; the input here never needs more than ASCII spaces to split.
    R.get_or_init(|| Regex::new(r"^(\S+)\s+([0-9]+)w$").expect("regex"))
}

/// JavaScript `\s`.
fn js_ws(c: char) -> bool {
    crate::liquid::value::js_space(c)
}

/// `a.webp 600w, b.webp 900w` → candidates; `None` when any is not a plain `<n>w` one.
fn parse(value: &str) -> Option<Vec<(String, f64)>> {
    // `split(/,(?=\s|$)/)`: a comma followed by whitespace or the end.
    let mut parts = Vec::new();
    let mut start = 0;
    let chars: Vec<(usize, char)> = value.char_indices().collect();
    for (i, &(at, c)) in chars.iter().enumerate() {
        if c == ',' {
            let next = chars.get(i + 1).map(|x| x.1);
            if next.map_or(true, js_ws) {
                parts.push(&value[start..at]);
                start = at + 1;
            }
        }
    }
    parts.push(&value[start..]);
    let mut out = Vec::new();
    for part in parts {
        let item = part.trim_matches(js_ws);
        if item.is_empty() {
            continue;
        }
        let m = candidate().captures(item)?;
        let width: f64 = m[2].parse().unwrap_or(f64::INFINITY);
        out.push((m[1].to_string(), width));
    }
    Some(out)
}

/// One srcset made honest. A list with anything we do not understand (an `x` density, a URL
/// with a comma), or with none of our copies, comes back as it was.
pub fn honest_srcset(value: &str) -> String {
    let Some(candidates) = parse(value) else { return value.to_string() };
    if candidates.is_empty() {
        return value.to_string();
    }
    let mut ours = false;
    let real: Vec<(String, f64)> = candidates
        .into_iter()
        .map(|(url, w)| match sized_copy().captures(&url) {
            Some(m) => {
                ours = true;
                let real: f64 = m[1].parse().unwrap_or(f64::INFINITY);
                (url, real)
            }
            None => (url, w),
        })
        .collect();
    if !ours {
        return value.to_string();
    }
    let mut seen_url = HashSet::new();
    let mut seen_width: Vec<f64> = Vec::new();
    let mut kept: Vec<(String, f64)> = Vec::new();
    for (url, w) in real {
        if seen_url.contains(&url) || seen_width.contains(&w) {
            continue;
        }
        seen_url.insert(url.clone());
        seen_width.push(w);
        kept.push((url, w));
    }
    kept.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
    kept.iter()
        .map(|(u, w)| format!("{u} {}w", crate::liquid::value::num_to_string(*w)))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Every srcset in a rendered piece of theme markup, made honest.
pub fn honest_srcsets(html: &str) -> String {
    if !html.to_ascii_lowercase().contains("srcset") {
        return html.to_string();
    }
    srcset_attr()
        .replace_all(html, |c: &regex::Captures| {
            let lead = &c[1];
            let quoted = &c[2];
            let quote = &quoted[..1];
            let inner = &quoted[1..quoted.len() - 1];
            let fixed = honest_srcset(inner);
            if fixed == inner {
                c[0].to_string()
            } else {
                format!("{lead}{quote}{fixed}{quote}")
            }
        })
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_our_copies_by_real_width() {
        let html = r#"<img srcset="/s/media/a-w480.webp 600w, /s/media/a-w480.webp 900w, /s/media/a-w960.webp 1200w" sizes="100vw">"#;
        assert_eq!(
            honest_srcsets(html),
            r#"<img srcset="/s/media/a-w480.webp 480w, /s/media/a-w960.webp 960w" sizes="100vw">"#
        );
    }

    #[test]
    fn leaves_foreign_and_density_lists() {
        assert_eq!(honest_srcset("/a.jpg 1x, /b.jpg 2x"), "/a.jpg 1x, /b.jpg 2x");
        assert_eq!(honest_srcset("/a.jpg 600w, /b.jpg 900w"), "/a.jpg 600w, /b.jpg 900w");
        assert_eq!(
            honest_srcsets("<link imagesrcset='/m/media/x-w320.avif 900w, /m/media/x-w160.avif 100w'>"),
            "<link imagesrcset='/m/media/x-w160.avif 160w, /m/media/x-w320.avif 320w'>"
        );
    }
}

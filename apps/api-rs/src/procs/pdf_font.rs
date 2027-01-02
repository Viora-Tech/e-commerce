//! The invoice fonts for the PDFs drawn in Rust (pdf_draw.rs): the same TrueType files TS
//! registers with react-pdf (`packages/invoices/fonts`, found the way `fontsDir()` finds them),
//! read from disk once. A small reader for the tables we need (cmap, hmtx, hhea, head, loca,
//! glyf) and a subsetter that keeps glyph ids (so `CIDToGIDMap /Identity` works) and empties
//! every glyph the document does not use. Shaping (GSUB ligatures and Indic reordering, GPOS
//! kerning and marks) is rustybuzz, as fontkit's `font.layout` does it for react-pdf.
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// One parsed font file.
pub(super) struct Font {
    pub name: String,
    /// The file's bytes, kept for the process (the fonts are read once).
    data: &'static [u8],
    face: rustybuzz::Face<'static>,
    tables: HashMap<[u8; 4], (usize, usize)>,
    pub upm: f32,
    pub ascent: f32,
    pub descent: f32,
    pub line_gap: f32,
    pub bbox: [i16; 4],
    advances: Vec<u16>,
    cmap: HashMap<u32, u16>,
    long_loca: bool,
    num_glyphs: u16,
}

/// One glyph out of `Font::shape`, in font units; `cluster` is the byte offset in the text of
/// the first character it was made from (clusters only grow, left to right).
#[derive(Clone, Copy, Debug)]
pub(super) struct Shaped {
    pub gid: u16,
    pub cluster: usize,
    pub x_adv: i32,
    pub x_off: i32,
    pub y_off: i32,
}

fn u16_at(d: &[u8], o: usize) -> u16 {
    d.get(o..o + 2).map(|b| u16::from_be_bytes([b[0], b[1]])).unwrap_or(0)
}
fn i16_at(d: &[u8], o: usize) -> i16 {
    u16_at(d, o) as i16
}
fn u32_at(d: &[u8], o: usize) -> u32 {
    d.get(o..o + 4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0)
}

impl Font {
    fn parse(name: &str, data: Vec<u8>) -> Option<Font> {
        let data: &'static [u8] = Box::leak(data.into_boxed_slice());
        let face = rustybuzz::Face::from_slice(data, 0)?;
        let n = u16_at(data, 4) as usize;
        let mut tables = HashMap::new();
        for i in 0..n {
            let r = 12 + i * 16;
            let tag: [u8; 4] = data.get(r..r + 4)?.try_into().ok()?;
            let off = u32_at(data, r + 8) as usize;
            let len = u32_at(data, r + 12) as usize;
            if off + len > data.len() {
                return None;
            }
            tables.insert(tag, (off, len));
        }
        let head = tables.get(b"head")?.0;
        let hhea = tables.get(b"hhea")?.0;
        let maxp = tables.get(b"maxp")?.0;
        let (hmtx, _) = *tables.get(b"hmtx")?;
        let upm = u16_at(data, head + 18) as f32;
        let bbox = [i16_at(data, head + 36), i16_at(data, head + 38), i16_at(data, head + 40), i16_at(data, head + 42)];
        let long_loca = i16_at(data, head + 50) == 1;
        let ascent = i16_at(data, hhea + 4) as f32;
        let descent = i16_at(data, hhea + 6) as f32;
        let line_gap = i16_at(data, hhea + 8) as f32;
        let n_hm = u16_at(data, hhea + 34) as usize;
        let num_glyphs = u16_at(data, maxp + 4);
        let mut advances = Vec::with_capacity(num_glyphs as usize);
        let mut last = 0u16;
        for g in 0..num_glyphs as usize {
            if g < n_hm {
                last = u16_at(data, hmtx + g * 4);
            }
            advances.push(last);
        }
        let cmap = read_cmap(data, tables.get(b"cmap")?.0);
        Some(Font { name: name.to_string(), data, face, tables, upm, ascent, descent, line_gap, bbox, advances, cmap, long_loca, num_glyphs })
    }

    /// `font.layout(text, undefined, undefined, undefined, 'ltr')`: the default features for the
    /// text's script, left to right.
    pub fn shape(&self, text: &str) -> Vec<Shaped> {
        let mut buf = rustybuzz::UnicodeBuffer::new();
        buf.push_str(text);
        buf.set_direction(rustybuzz::Direction::LeftToRight);
        buf.guess_segment_properties();
        let out = rustybuzz::shape(&self.face, &[], buf);
        out.glyph_infos()
            .iter()
            .zip(out.glyph_positions())
            .map(|(i, p)| Shaped { gid: i.glyph_id as u16, cluster: i.cluster as usize, x_adv: p.x_advance, x_off: p.x_offset, y_off: p.y_offset })
            .collect()
    }

    pub fn glyph(&self, c: char) -> u16 {
        self.cmap.get(&(c as u32)).copied().unwrap_or(0)
    }

    /// The advance of a glyph in font units.
    pub fn advance(&self, gid: u16) -> f32 {
        self.advances.get(gid as usize).copied().unwrap_or(0) as f32
    }

    /// `ascent - descent + lineGap` at `size` (textkit's line height).
    pub fn line_height(&self, size: f32) -> f32 {
        (self.ascent - self.descent + self.line_gap) * size / self.upm
    }

    fn table(&self, tag: &[u8; 4]) -> Option<&[u8]> {
        self.tables.get(tag).map(|&(o, l)| &self.data[o..o + l])
    }

    fn glyph_range(&self, gid: u16) -> (usize, usize) {
        let Some(&(loca, _)) = self.tables.get(b"loca") else { return (0, 0) };
        let g = gid as usize;
        if self.long_loca {
            (u32_at(self.data, loca + g * 4) as usize, u32_at(self.data, loca + g * 4 + 4) as usize)
        } else {
            (u16_at(self.data, loca + g * 2) as usize * 2, u16_at(self.data, loca + g * 2 + 2) as usize * 2)
        }
    }

    /// The font file with only `used` glyphs (and the parts of composites they use) kept; glyph
    /// ids stay the same. Hinting tables and cmap come along unchanged.
    pub fn subset(&self, used: &BTreeSet<u16>) -> Vec<u8> {
        let Some(&(glyf, glyf_len)) = self.tables.get(b"glyf") else { return self.data.to_vec() };
        let mut keep: BTreeSet<u16> = used.clone();
        keep.insert(0);
        let mut todo: Vec<u16> = keep.iter().copied().collect();
        while let Some(g) = todo.pop() {
            let (a, b) = self.glyph_range(g);
            if b <= a || glyf + b > glyf + glyf_len {
                continue;
            }
            let d = &self.data[glyf + a..glyf + b];
            if i16_at(d, 0) >= 0 {
                continue;
            }
            // Composite: walk its components.
            let mut o = 10;
            loop {
                let flags = u16_at(d, o);
                let comp = u16_at(d, o + 2);
                if comp < self.num_glyphs && keep.insert(comp) {
                    todo.push(comp);
                }
                o += 4 + if flags & 1 != 0 { 4 } else { 2 };
                if flags & 8 != 0 {
                    o += 2;
                } else if flags & 0x40 != 0 {
                    o += 4;
                } else if flags & 0x80 != 0 {
                    o += 8;
                }
                if flags & 0x20 == 0 || o >= d.len() {
                    break;
                }
            }
        }
        let mut new_glyf: Vec<u8> = Vec::new();
        let mut loca: Vec<u8> = Vec::with_capacity((self.num_glyphs as usize + 1) * 4);
        for g in 0..self.num_glyphs {
            loca.extend_from_slice(&(new_glyf.len() as u32).to_be_bytes());
            if keep.contains(&g) {
                let (a, b) = self.glyph_range(g);
                if b > a && b <= glyf_len {
                    new_glyf.extend_from_slice(&self.data[glyf + a..glyf + b]);
                    while new_glyf.len() % 4 != 0 {
                        new_glyf.push(0);
                    }
                }
            }
        }
        loca.extend_from_slice(&(new_glyf.len() as u32).to_be_bytes());
        let mut head = self.table(b"head").map(<[u8]>::to_vec).unwrap_or_default();
        if head.len() >= 52 {
            head[8..12].copy_from_slice(&[0, 0, 0, 0]);
            head[50..52].copy_from_slice(&1i16.to_be_bytes());
        }
        let mut out: BTreeMap<[u8; 4], Vec<u8>> = BTreeMap::new();
        out.insert(*b"head", head);
        out.insert(*b"glyf", new_glyf);
        out.insert(*b"loca", loca);
        for tag in [b"hhea", b"hmtx", b"maxp", b"cmap", b"cvt ", b"fpgm", b"prep", b"OS/2", b"name"] {
            if let Some(t) = self.table(tag) {
                out.insert(*tag, t.to_vec());
            }
        }
        write_sfnt(&out)
    }
}

fn read_cmap(d: &[u8], cmap: usize) -> HashMap<u32, u16> {
    let n = u16_at(d, cmap + 2) as usize;
    let mut best: Option<(u32, usize)> = None;
    for i in 0..n {
        let r = cmap + 4 + i * 8;
        let (pid, eid) = (u16_at(d, r), u16_at(d, r + 2));
        let off = cmap + u32_at(d, r + 4) as usize;
        let format = u16_at(d, off);
        let rank = match (pid, eid, format) {
            (3, 10, 12) | (0, 4, 12) | (0, 6, 12) => 3,
            (3, 1, 4) | (0, 3, 4) | (0, _, 4) => 2,
            _ => 0,
        };
        if rank > 0 && best.map_or(true, |(b, _)| rank > b) {
            best = Some((rank, off));
        }
    }
    let mut map = HashMap::new();
    let Some((_, off)) = best else { return map };
    match u16_at(d, off) {
        4 => {
            let segs = u16_at(d, off + 6) as usize / 2;
            let ends = off + 14;
            let starts = ends + segs * 2 + 2;
            let deltas = starts + segs * 2;
            let ranges = deltas + segs * 2;
            for s in 0..segs {
                let end = u16_at(d, ends + s * 2) as u32;
                let start = u16_at(d, starts + s * 2) as u32;
                let delta = u16_at(d, deltas + s * 2);
                let ro = u16_at(d, ranges + s * 2) as usize;
                if start > end {
                    continue;
                }
                for c in start..=end.min(0xFFFE) {
                    let g = if ro == 0 {
                        (c as u16).wrapping_add(delta)
                    } else {
                        let at = ranges + s * 2 + ro + (c - start) as usize * 2;
                        let g = u16_at(d, at);
                        if g == 0 { 0 } else { g.wrapping_add(delta) }
                    };
                    if g != 0 {
                        map.insert(c, g);
                    }
                }
            }
        }
        12 => {
            let groups = u32_at(d, off + 12) as usize;
            for i in 0..groups {
                let r = off + 16 + i * 12;
                let (s, e, g) = (u32_at(d, r), u32_at(d, r + 4), u32_at(d, r + 8));
                if e < s || e - s > 0x10000 {
                    continue;
                }
                for c in s..=e {
                    let gid = g + (c - s);
                    if gid != 0 && gid <= u16::MAX as u32 {
                        map.insert(c, gid as u16);
                    }
                }
            }
        }
        _ => {}
    }
    map
}

fn write_sfnt(tables: &BTreeMap<[u8; 4], Vec<u8>>) -> Vec<u8> {
    let n = tables.len() as u16;
    let mut es = 0u16;
    while (1u16 << (es + 1)) <= n {
        es += 1;
    }
    let sr = (1u16 << es) * 16;
    let mut out = Vec::new();
    out.extend_from_slice(&0x0001_0000u32.to_be_bytes());
    out.extend_from_slice(&n.to_be_bytes());
    out.extend_from_slice(&sr.to_be_bytes());
    out.extend_from_slice(&es.to_be_bytes());
    out.extend_from_slice(&(n * 16 - sr).to_be_bytes());
    let mut off = 12 + tables.len() * 16;
    let mut body = Vec::new();
    for (tag, t) in tables {
        let sum = t.chunks(4).fold(0u32, |a, c| {
            let mut b = [0u8; 4];
            b[..c.len()].copy_from_slice(c);
            a.wrapping_add(u32::from_be_bytes(b))
        });
        out.extend_from_slice(tag);
        out.extend_from_slice(&sum.to_be_bytes());
        out.extend_from_slice(&(off as u32).to_be_bytes());
        out.extend_from_slice(&(t.len() as u32).to_be_bytes());
        body.extend_from_slice(t);
        while body.len() % 4 != 0 {
            body.push(0);
        }
        off = 12 + tables.len() * 16 + body.len();
    }
    out.extend_from_slice(&body);
    out
}

/// The families TS registers (`FONT_FILES` in invoices/src/pdf/fonts.ts).
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(super) enum Family {
    Inter,
    Noto,
    Geist,
    GeistMono,
    Devanagari,
    /// Noto Sans SC: `fontStack` adds it when the text has CJK.
    Cjk,
}

const FILES: &[(Family, u16, &str)] = &[
    (Family::Inter, 400, "inter/Inter-Regular.ttf"),
    (Family::Inter, 500, "inter/Inter-Medium.ttf"),
    (Family::Inter, 600, "inter/Inter-SemiBold.ttf"),
    (Family::Inter, 700, "inter/Inter-Bold.ttf"),
    (Family::Noto, 400, "noto/NotoSans-Regular.ttf"),
    (Family::Noto, 700, "noto/NotoSans-Bold.ttf"),
    (Family::Geist, 400, "geist/Geist-Regular.ttf"),
    (Family::Geist, 600, "geist/Geist-SemiBold.ttf"),
    (Family::Geist, 700, "geist/Geist-Bold.ttf"),
    (Family::GeistMono, 500, "geist/GeistMono-Medium.ttf"),
    (Family::Devanagari, 400, "noto/NotoSansDevanagari-Regular.ttf"),
    (Family::Devanagari, 700, "noto/NotoSansDevanagari-Bold.ttf"),
    (Family::Cjk, 400, "noto/NotoSansSC-Regular.ttf"),
];

pub(super) struct Fonts {
    pub fonts: Vec<Font>,
    by: HashMap<(Family, u16), usize>,
}

impl Fonts {
    /// The face for a family at a weight, as CSS (and react-pdf) match weights: 400 tries 500
    /// first, 500 tries 400 first, then lighter ones going down, then heavier going up; above 500
    /// heavier going up first, then lighter going down.
    pub fn face(&self, fam: Family, weight: u16) -> Option<usize> {
        let mut have: Vec<u16> = self.by.keys().filter(|(f, _)| *f == fam).map(|(_, w)| *w).collect();
        have.sort_unstable();
        if have.contains(&weight) {
            return self.by.get(&(fam, weight)).copied();
        }
        let below = have.iter().rev().copied().filter(|w| *w < weight);
        let above = have.iter().copied().filter(|w| *w > weight);
        let pick = if weight > 500 {
            above.chain(below).next()
        } else {
            let first = if weight == 400 && have.contains(&500) {
                Some(500)
            } else if weight == 500 && have.contains(&400) {
                Some(400)
            } else {
                None
            };
            first.or_else(|| below.chain(above).next())
        };
        pick.and_then(|w| self.by.get(&(fam, w)).copied())
    }
}

/// `fontsDir()`: INVOICE_FONTS_DIR, else `packages/invoices/fonts` above the working directory.
fn fonts_dir() -> Option<PathBuf> {
    let cwd = std::env::current_dir().ok()?;
    let mut c: Vec<PathBuf> = Vec::new();
    if let Ok(d) = std::env::var("INVOICE_FONTS_DIR") {
        if !d.is_empty() {
            c.push(PathBuf::from(d));
        }
    }
    c.push(cwd.join("../../packages/invoices/fonts"));
    c.push(cwd.join("packages/invoices/fonts"));
    c.push(cwd.join("../packages/invoices/fonts"));
    c.into_iter().find(|d| Path::new(d).join("inter").join("Inter-Regular.ttf").exists())
}

/// `GET /api/apps/gst-invoices/fonts/[...file]` (admin route, for the settings live preview,
/// pdf-preview.tsx): only the files the font table names, `font/ttf`, cached for a year; anything
/// else is 404 "Not found". With no fonts folder (or a file that cannot be read) TS fails with a
/// 500, so api-rs hands back and TS answers.
pub(crate) async fn serve_preview_font(axum::extract::Path(file): axum::extract::Path<String>) -> axum::response::Response {
    use axum::http::{header, StatusCode};
    use axum::response::IntoResponse;
    let Some((_, _, rel)) = FILES.iter().find(|(_, _, f)| *f == file) else {
        // `new Response('Not found')`: Node's content type for a string body.
        return (StatusCode::NOT_FOUND, [(header::CONTENT_TYPE, "text/plain;charset=UTF-8")], "Not found").into_response();
    };
    let Some(dir) = fonts_dir() else { return crate::rpc::fallback("invoice fonts not found (INVOICE_FONTS_DIR)") };
    let path = dir.join(rel);
    match tokio::task::spawn_blocking(move || std::fs::read(path)).await {
        Ok(Ok(bytes)) => ([(header::CONTENT_TYPE, "font/ttf"), (header::CACHE_CONTROL, "public, max-age=31536000, immutable")], bytes).into_response(),
        _ => crate::rpc::fallback("invoice font file not readable"),
    }
}

/// The fonts, read once; None when the directory is missing (the caller hands back).
pub(super) fn fonts() -> Option<&'static Fonts> {
    static F: OnceLock<Option<Fonts>> = OnceLock::new();
    F.get_or_init(|| {
        let dir = fonts_dir()?;
        let mut fonts = Vec::new();
        let mut by = HashMap::new();
        for (fam, w, file) in FILES {
            let data = std::fs::read(dir.join(file)).ok()?;
            let stem = file.rsplit('/').next().unwrap_or(file).trim_end_matches(".ttf");
            let font = Font::parse(stem, data)?;
            by.insert((*fam, *w), fonts.len());
            fonts.push(font);
        }
        Some(Fonts { fonts, by })
    })
    .as_ref()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::Path as P;
    use axum::http::StatusCode;

    #[tokio::test]
    async fn preview_font_route_like_ts() {
        let r = serve_preview_font(P("OFL.txt".to_string())).await;
        assert_eq!(r.status(), StatusCode::NOT_FOUND);
        assert_eq!(r.headers()["content-type"], "text/plain;charset=UTF-8");
        let r = serve_preview_font(P("inter/../inter/Inter-Regular.ttf".to_string())).await;
        assert_eq!(r.status(), StatusCode::NOT_FOUND);
        // `cargo test` runs in apps/api-rs, so the repo's packages/invoices/fonts is found.
        let r = serve_preview_font(P("inter/Inter-Regular.ttf".to_string())).await;
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.headers()["content-type"], "font/ttf");
        assert_eq!(r.headers()["cache-control"], "public, max-age=31536000, immutable");
        let body = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
        let disk = std::fs::read(fonts_dir().unwrap().join("inter/Inter-Regular.ttf")).unwrap();
        assert_eq!(body.as_ref(), disk.as_slice());
    }
}

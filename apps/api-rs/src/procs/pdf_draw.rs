//! Drawing the react-pdf documents in Rust: a small box-and-text layout (the parts of flexbox
//! the TS templates use: columns, rows, flex, % widths, padding, margins, gaps, borders,
//! backgrounds, justify/align) and a PDF writer on lopdf with the invoice fonts (pdf_font.rs)
//! embedded as subset CID fonts with a ToUnicode map, so text reads back like react-pdf's.
//!
//! What parity compares is each page's text and the page count, so every text node is drawn in
//! tree order, one string per line run, like react-pdf. A page whose content would not fit
//! with room to spare refuses (`Err`): react-pdf's page breaks are not copied, the caller hands
//! the document back to TS.
//!
//! Text goes the way textkit takes it: each character to the first face of the stack that has
//! it (`fontSubstitution`, the stack's last face when none has), each run of one face shaped
//! with rustybuzz (fontkit's `layout`: ligatures, Devanagari reordering, GPOS kerning), lines
//! broken and aligned on the shaped advances, and the glyphs written as react-pdf's
//! `_renderGlyphs` writes them (TJ adjustments for kerning and letter spacing, a `Tm` around a
//! glyph with an offset). The ToUnicode map gives each glyph the characters fontkit gives it,
//! first use wins (`encodeGlyphs`).
use super::pdf_font::{fonts, Family, Fonts};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt::Write as _;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) struct Rgb(pub f32, pub f32, pub f32);

/// `#rrggbb` (or `#rgb`); anything else is black.
pub(super) fn hex(s: &str) -> Rgb {
    let h = s.trim_start_matches('#');
    let full: String = if h.len() == 3 { h.chars().flat_map(|c| [c, c]).collect() } else { h.to_string() };
    if full.len() != 6 || !full.chars().all(|c| c.is_ascii_hexdigit()) {
        return Rgb(0.0, 0.0, 0.0);
    }
    let p = |i: usize| u8::from_str_radix(&full[i..i + 2], 16).unwrap_or(0) as f32 / 255.0;
    Rgb(p(0), p(2), p(4))
}

#[allow(dead_code)] // the flexbox values the templates may use
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) enum Just {
    #[default]
    Start,
    End,
    Center,
    Between,
    Around,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Al {
    Start,
    Center,
    End,
    Stretch,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum TA {
    Left,
    Center,
    Right,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Len {
    Pt(f32),
    Pct(f32),
}

/// One node's style. Text properties left `None` inherit from the parent, as in react-pdf.
#[derive(Clone, Debug, Default)]
pub(super) struct S {
    pub row: bool,
    pub flex: f32,
    pub w: Option<Len>,
    pub h: Option<f32>,
    pub maxw: Option<f32>,
    pub min_h: Option<f32>,
    pub pad: [f32; 4],
    pub mar: [f32; 4],
    pub gap: f32,
    pub bw: [f32; 4],
    pub bc: Option<Rgb>,
    pub dashed: bool,
    pub bg: Option<Rgb>,
    pub justify: Just,
    pub align: Option<Al>,
    pub align_self: Option<Al>,
    pub size: Option<f32>,
    pub weight: Option<u16>,
    pub color: Option<Rgb>,
    pub talign: Option<TA>,
    pub ls: Option<f32>,
    pub upper: bool,
    pub lh: Option<f32>,
    pub mono: bool,
}

/// A style to build on: `st().row().pad2(8.0, 12.0)`.
pub(super) fn st() -> S {
    S::default()
}

#[allow(dead_code)] // the style builders the templates may use
impl S {
    pub fn row(mut self) -> S {
        self.row = true;
        self
    }
    pub fn flex(mut self, f: f32) -> S {
        self.flex = f;
        self
    }
    pub fn w(mut self, v: f32) -> S {
        self.w = Some(Len::Pt(v));
        self
    }
    pub fn wp(mut self, pct: f32) -> S {
        self.w = Some(Len::Pct(pct));
        self
    }
    pub fn maxw(mut self, v: f32) -> S {
        self.maxw = Some(v);
        self
    }
    pub fn h(mut self, v: f32) -> S {
        self.h = Some(v);
        self
    }
    pub fn min_h(mut self, v: f32) -> S {
        self.min_h = Some(v);
        self
    }
    pub fn pad(mut self, v: f32) -> S {
        self.pad = [v; 4];
        self
    }
    /// paddingVertical, paddingHorizontal.
    pub fn pad2(mut self, v: f32, h: f32) -> S {
        self.pad = [v, h, v, h];
        self
    }
    pub fn pt(mut self, v: f32) -> S {
        self.pad[0] = v;
        self
    }
    pub fn pr(mut self, v: f32) -> S {
        self.pad[1] = v;
        self
    }
    pub fn pb(mut self, v: f32) -> S {
        self.pad[2] = v;
        self
    }
    pub fn pl(mut self, v: f32) -> S {
        self.pad[3] = v;
        self
    }
    pub fn mar2(mut self, v: f32, h: f32) -> S {
        self.mar = [v, h, v, h];
        self
    }
    pub fn mt(mut self, v: f32) -> S {
        self.mar[0] = v;
        self
    }
    pub fn mr(mut self, v: f32) -> S {
        self.mar[1] = v;
        self
    }
    pub fn mb(mut self, v: f32) -> S {
        self.mar[2] = v;
        self
    }
    pub fn ml(mut self, v: f32) -> S {
        self.mar[3] = v;
        self
    }
    pub fn gap(mut self, v: f32) -> S {
        self.gap = v;
        self
    }
    pub fn border(mut self, w: f32, c: &str) -> S {
        self.bw = [w; 4];
        self.bc = Some(hex(c));
        self
    }
    pub fn bt(mut self, w: f32, c: &str) -> S {
        self.bw[0] = w;
        self.bc = Some(hex(c));
        self
    }
    pub fn br(mut self, w: f32, c: &str) -> S {
        self.bw[1] = w;
        self.bc = Some(hex(c));
        self
    }
    pub fn bb(mut self, w: f32, c: &str) -> S {
        self.bw[2] = w;
        self.bc = Some(hex(c));
        self
    }
    pub fn bl(mut self, w: f32, c: &str) -> S {
        self.bw[3] = w;
        self.bc = Some(hex(c));
        self
    }
    pub fn dashed(mut self) -> S {
        self.dashed = true;
        self
    }
    pub fn bg(mut self, c: &str) -> S {
        self.bg = Some(hex(c));
        self
    }
    pub fn justify(mut self, j: Just) -> S {
        self.justify = j;
        self
    }
    pub fn between(self) -> S {
        self.justify(Just::Between)
    }
    pub fn items(mut self, a: Al) -> S {
        self.align = Some(a);
        self
    }
    pub fn self_(mut self, a: Al) -> S {
        self.align_self = Some(a);
        self
    }
    pub fn size(mut self, v: f32) -> S {
        self.size = Some(v);
        self
    }
    pub fn weight(mut self, v: u16) -> S {
        self.weight = Some(v);
        self
    }
    pub fn bold(self) -> S {
        self.weight(700)
    }
    pub fn color(mut self, c: &str) -> S {
        self.color = Some(hex(c));
        self
    }
    pub fn talign(mut self, a: TA) -> S {
        self.talign = Some(a);
        self
    }
    pub fn right(self) -> S {
        self.talign(TA::Right)
    }
    pub fn center(self) -> S {
        self.talign(TA::Center)
    }
    pub fn ls(mut self, v: f32) -> S {
        self.ls = Some(v);
        self
    }
    pub fn upper(mut self) -> S {
        self.upper = true;
        self
    }
    pub fn lh(mut self, v: f32) -> S {
        self.lh = Some(v);
        self
    }
    pub fn mono(mut self) -> S {
        self.mono = true;
        self
    }
}

/// A node: a box of children, a text, filled bars (barcodes), or an empty box.
#[derive(Clone, Debug)]
pub(super) enum N {
    B(S, Vec<N>),
    T(S, String),
    Bars { s: S, w: f32, h: f32, bars: Vec<(f32, f32)>, color: Rgb },
}

pub(super) fn bx(s: S, kids: Vec<N>) -> N {
    N::B(s, kids)
}
pub(super) fn tx(s: S, text: impl Into<String>) -> N {
    N::T(s, text.into())
}

impl N {
    fn style(&self) -> &S {
        match self {
            N::B(s, _) | N::T(s, _) => s,
            N::Bars { s, .. } => s,
        }
    }
}

/// The text style a node passes down.
#[derive(Clone, Copy, Debug)]
struct TS {
    fam: [Family; 2],
    size: f32,
    weight: u16,
    color: Rgb,
    talign: TA,
    ls: f32,
    upper: bool,
    lh: Option<f32>,
    mono: bool,
}

impl TS {
    fn with(&self, s: &S) -> TS {
        TS {
            fam: self.fam,
            size: s.size.unwrap_or(self.size),
            weight: s.weight.unwrap_or(self.weight),
            color: s.color.unwrap_or(self.color),
            talign: s.talign.unwrap_or(self.talign),
            ls: s.ls.unwrap_or(self.ls),
            upper: s.upper || self.upper,
            lh: s.lh.or(self.lh),
            mono: s.mono || self.mono,
        }
    }
}

/// One shaped glyph, ready to break and draw.
#[derive(Clone, Debug)]
struct G {
    face: usize,
    gid: u16,
    /// The characters the ToUnicode map gives the glyph (fontkit's `codePoints`).
    text: String,
    /// The pen advance in points, kerning and letter spacing included.
    adv: f32,
    /// The glyph's own width (hmtx) in points, as the PDF's `W` array has it.
    width: f32,
    /// x / y offset in points (GPOS marks).
    off: (f32, f32),
    /// The glyph was drawn for a space (a break opportunity; not counted at a line's end).
    space: bool,
    /// The first glyph of a cluster: a line may break before it.
    brk: bool,
}

/// A run of glyphs in one face.
#[derive(Clone, Debug)]
struct Seg {
    face: usize,
    glyphs: Vec<G>,
    x: f32,
}

#[derive(Clone, Debug)]
struct Line {
    segs: Vec<Seg>,
    width: f32,
    height: f32,
    ascent: f32,
}

/// CJK radicals through unified ideographs, compatibility ideographs, full-width forms (the
/// `CJK` test of `fontStack`).
pub(super) fn has_cjk(text: &str) -> bool {
    text.chars().any(|c| matches!(c as u32, 0x2E80..=0x9FFF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF))
}

struct Ctx<'a> {
    f: &'a Fonts,
    /// `fontStack` added Noto Sans SC.
    cjk: bool,
    cache: HashMap<(String, u32, u16, u32, bool, bool), Vec<G>>,
}

/// The characters each glyph of one shaped cluster stands for, as fontkit tracks `codePoints`:
/// a glyph that is the cmap glyph of one of the cluster's characters takes it; the rest of the
/// characters (in text order) go to the first other glyph (a ligature, half form, reph or
/// contextual alternate takes the characters it was made from); further glyphs get none.
fn cluster_texts(font: &super::pdf_font::Font, chars: &[char], gids: &[u16]) -> Vec<String> {
    if gids.len() == 1 {
        return vec![chars.iter().collect()];
    }
    let mut taken = vec![false; chars.len()];
    let mut out: Vec<Option<String>> = vec![None; gids.len()];
    for (gi, g) in gids.iter().enumerate() {
        if let Some(ci) = (0..chars.len()).find(|&ci| !taken[ci] && font.glyph(chars[ci]) == *g && *g != 0) {
            taken[ci] = true;
            out[gi] = Some(chars[ci].to_string());
        }
    }
    // Devanagari's pre-base vowel sign ि is moved in front of its consonant cluster and often
    // drawn with a GSUB width variant the cmap does not name. fontkit keeps each glyph's own
    // code points through substitutions, so that first glyph reads back as ि alone and the
    // conjunct after it gets the rest ("िप्रं" for प्रिं).
    if out.first().is_some_and(Option::is_none) {
        if let Some(ci) = (0..chars.len()).find(|&ci| !taken[ci] && chars[ci] == '\u{93f}') {
            taken[ci] = true;
            out[0] = Some('\u{93f}'.to_string());
        }
    }
    // A Devanagari sign after the conjunct (ं, ँ, ः, a vowel sign, a stress mark) drawn with a
    // GSUB variant keeps its own code point in fontkit too: when the last glyph is still empty
    // and another empty glyph is left for the conjunct, it takes the last untaken sign.
    let empty = out.iter().filter(|o| o.is_none()).count();
    if empty >= 2 && out.last().is_some_and(Option::is_none) {
        if let Some(ci) = (0..chars.len()).rev().find(|&ci| !taken[ci]) {
            let c = chars[ci] as u32;
            if matches!(c, 0x900..=0x903 | 0x93a..=0x93c | 0x93e | 0x940..=0x94c | 0x94e | 0x94f | 0x951..=0x957 | 0x962 | 0x963) {
                taken[ci] = true;
                let last = out.len() - 1;
                out[last] = Some(chars[ci].to_string());
            }
        }
    }
    let rest: String = chars.iter().zip(&taken).filter(|(_, t)| !**t).map(|(c, _)| *c).collect();
    if !rest.is_empty() {
        match out.iter().position(Option::is_none) {
            Some(gi) => out[gi] = Some(rest),
            None => {
                if let Some(Some(first)) = out.first_mut() {
                    first.push_str(&rest);
                }
            }
        }
    }
    out.into_iter().map(Option::unwrap_or_default).collect()
}

impl Ctx<'_> {
    fn faces(&self, ts: &TS) -> Vec<usize> {
        let mut fams: Vec<Family> = if ts.mono { vec![Family::GeistMono, ts.fam[0], ts.fam[1]] } else { ts.fam.to_vec() };
        if self.cjk {
            fams.push(Family::Cjk);
        }
        let weight = if ts.mono { 500 } else { ts.weight };
        fams.into_iter().filter_map(|f| self.f.face(f, weight)).collect()
    }

    /// `pickFontFromFontStack`: the first face with a glyph for `c`, else the stack's last (the
    /// mono stack is GeistMono alone in TS).
    fn char_face(&self, faces: &[usize], mono: bool, c: char) -> usize {
        for &fi in faces {
            if self.f.fonts[fi].glyph(c) != 0 {
                return fi;
            }
        }
        if mono { faces.first() } else { faces.last() }.copied().unwrap_or(0)
    }

    /// Shaped glyphs for `text` (no line breaks): split into runs by face, each run shaped.
    fn shape(&mut self, ts: &TS, text: &str) -> Vec<G> {
        let key = (text.to_string(), ts.size.to_bits(), ts.weight, ts.ls.to_bits(), ts.upper, ts.mono);
        if let Some(g) = self.cache.get(&key) {
            return g.clone();
        }
        let faces = self.faces(ts);
        let up: String = if ts.upper { text.to_uppercase() } else { text.to_string() };
        let clean: String = up.chars().filter(|c| *c != '\r').map(|c| if c == '\t' { ' ' } else { c }).collect();
        // Runs of one face (U+00AD keeps the face before it).
        let mut runs: Vec<(usize, String)> = Vec::new();
        for c in clean.chars() {
            let fi = match (c, runs.last()) {
                ('\u{ad}', Some((f, _))) => *f,
                _ => self.char_face(&faces, ts.mono, c),
            };
            match runs.last_mut() {
                Some((f, s)) if *f == fi => s.push(c),
                _ => runs.push((fi, c.to_string())),
            }
        }
        let mut out = Vec::new();
        for (fi, run) in runs {
            let font = &self.f.fonts[fi];
            let scale = ts.size / font.upm;
            let shaped = font.shape(&run);
            let mut i = 0;
            while i < shaped.len() {
                let cl = shaped[i].cluster;
                let mut j = i;
                while j < shaped.len() && shaped[j].cluster == cl {
                    j += 1;
                }
                let next = shaped.get(j).map_or(run.len(), |g| g.cluster).max(cl).min(run.len());
                let chars: Vec<char> = run.get(cl..next).unwrap_or("").chars().collect();
                let gids: Vec<u16> = shaped[i..j].iter().map(|g| g.gid).collect();
                let texts = cluster_texts(font, &chars, &gids);
                for (k, g) in shaped[i..j].iter().enumerate() {
                    let text = texts.get(k).cloned().unwrap_or_default();
                    out.push(G {
                        face: fi,
                        gid: g.gid,
                        space: text == " ",
                        text,
                        adv: g.x_adv as f32 * scale + ts.ls,
                        width: font.advance(g.gid) * scale,
                        off: (g.x_off as f32 * scale, g.y_off as f32 * scale),
                        brk: k == 0,
                    });
                }
                i = j;
            }
        }
        self.cache.insert(key, out.clone());
        out
    }

    fn line_metrics(&self, ts: &TS, faces: &BTreeSet<usize>) -> (f32, f32) {
        let primary = self.faces(ts).first().copied().unwrap_or(0);
        let mut h: f32 = 0.0;
        let mut asc: f32 = 0.0;
        for &fi in faces.iter().chain(std::iter::once(&primary)) {
            let f = &self.f.fonts[fi];
            h = h.max(f.line_height(ts.size));
            asc = asc.max(f.ascent * ts.size / f.upm);
        }
        match ts.lh {
            // react-pdf reads a unitless lineHeight as a multiple of the font size.
            Some(m) => {
                let lh = m * ts.size;
                (lh, asc + (lh - h) / 2.0)
            }
            None => (h, asc),
        }
    }

    /// The text broken into lines no wider than `width` (greedy, at spaces; a word wider than
    /// the line breaks between clusters, as textkit does with hyphenation off). Widths are the
    /// shaped advances.
    fn lines(&mut self, ts: &TS, text: &str, width: f32) -> Vec<Line> {
        let mut out = Vec::new();
        for para in text.split('\n') {
            let gl = self.shape(ts, para);
            let mut start = 0;
            while start < gl.len() {
                // Find the break.
                let mut w = 0.0;
                let mut end = start;
                let mut last_space: Option<usize> = None;
                while end < gl.len() {
                    let g = &gl[end];
                    if g.space {
                        last_space = Some(end);
                    } else if g.brk && w + g.adv > width + 0.01 && end > start {
                        break;
                    }
                    w += g.adv;
                    end += 1;
                }
                let stop = if end >= gl.len() {
                    gl.len()
                } else if let Some(sp) = last_space.filter(|sp| *sp > start) {
                    sp + 1
                } else {
                    end.max(start + 1)
                };
                out.push(self.make_line(ts, &gl[start..stop]));
                start = stop;
            }
        }
        out
    }

    fn make_line(&self, ts: &TS, gl: &[G]) -> Line {
        let mut segs: Vec<Seg> = Vec::new();
        let mut x = 0.0;
        let mut width = 0.0;
        let mut used = BTreeSet::new();
        for g in gl {
            match segs.last_mut() {
                Some(s) if s.face == g.face => s.glyphs.push(g.clone()),
                _ => segs.push(Seg { face: g.face, glyphs: vec![g.clone()], x }),
            }
            used.insert(g.face);
            x += g.adv;
            if !g.space {
                width = x;
            }
        }
        let (height, ascent) = self.line_metrics(ts, &used);
        Line { segs, width, height, ascent }
    }

    /// The widest line of `text` without wrapping.
    fn text_max(&mut self, ts: &TS, text: &str) -> f32 {
        text.split('\n')
            .map(|p| {
                let gl = self.shape(ts, p.trim_end());
                gl.iter().map(|g| g.adv).sum::<f32>()
            })
            .fold(0.0, f32::max)
    }

    /// Max-content width of a node, margins excluded.
    fn max_w(&mut self, n: &N, ts: &TS) -> f32 {
        let m = self.max_w_raw(n, ts);
        n.style().maxw.map_or(m, |x| m.min(x))
    }

    fn max_w_raw(&mut self, n: &N, ts: &TS) -> f32 {
        let s = n.style();
        if let Some(Len::Pt(w)) = s.w {
            return w;
        }
        let ts = ts.with(s);
        let edge = s.pad[1] + s.pad[3] + s.bw[1] + s.bw[3];
        match n {
            N::T(_, t) => self.text_max(&ts, t) + edge,
            N::Bars { w, .. } => *w + edge,
            N::B(s, kids) => {
                let ws: Vec<f32> = kids.iter().map(|k| self.max_w(k, &ts) + k.style().mar[1] + k.style().mar[3]).collect();
                let inner = if s.row {
                    ws.iter().sum::<f32>() + s.gap * (kids.len().saturating_sub(1)) as f32
                } else {
                    ws.iter().copied().fold(0.0, f32::max)
                };
                inner + edge
            }
        }
    }

    /// The width each child of a row gets.
    fn row_widths(&mut self, s: &S, kids: &[N], cw: f32, ts: &TS) -> Vec<f32> {
        let gaps = s.gap * kids.len().saturating_sub(1) as f32;
        let mut base: Vec<f32> = Vec::with_capacity(kids.len());
        for k in kids {
            let ks = k.style();
            let b = match ks.w {
                Some(Len::Pt(w)) => w,
                Some(Len::Pct(p)) => cw * p / 100.0,
                None if ks.flex > 0.0 => 0.0,
                None => self.max_w(k, ts),
            };
            base.push(b);
        }
        let used: f32 = base.iter().sum::<f32>() + kids.iter().map(|k| k.style().mar[1] + k.style().mar[3]).sum::<f32>() + gaps;
        let free = cw - used;
        let grow: f32 = kids.iter().map(|k| k.style().flex).sum();
        if free > 0.0 && grow > 0.0 {
            for (b, k) in base.iter_mut().zip(kids) {
                *b += free * k.style().flex / grow;
            }
        } else if free < 0.0 {
            // Shrink the children without a fixed width, in proportion to their size.
            let shrinkable: f32 = base.iter().zip(kids).filter(|(_, k)| k.style().w.is_none()).map(|(b, _)| *b).sum();
            if shrinkable > 0.0 {
                for (b, k) in base.iter_mut().zip(kids) {
                    if k.style().w.is_none() {
                        *b = (*b + free * *b / shrinkable).max(0.0);
                    }
                }
            }
        }
        base
    }

    /// The width a child of a column gets.
    fn col_width(&mut self, parent: &S, k: &N, cw: f32, ts: &TS) -> f32 {
        let ks = k.style();
        let avail = (cw - ks.mar[1] - ks.mar[3]).max(0.0);
        match ks.w {
            Some(Len::Pt(w)) => w,
            Some(Len::Pct(p)) => cw * p / 100.0,
            None => {
                let al = ks.align_self.or(parent.align).unwrap_or(Al::Stretch);
                if al == Al::Stretch {
                    avail
                } else {
                    self.max_w(k, ts).min(avail)
                }
            }
        }
    }

    /// Height of a node laid out `w` wide (border box, margins excluded).
    fn height(&mut self, n: &N, w: f32, ts: &TS) -> f32 {
        let s = n.style();
        let ts = ts.with(s);
        let cw = (w - s.pad[1] - s.pad[3] - s.bw[1] - s.bw[3]).max(0.0);
        let inner = match n {
            N::T(_, t) => self.lines(&ts, t, cw).iter().map(|l| l.height).sum(),
            N::Bars { h, .. } => *h,
            N::B(s, kids) => {
                if s.row {
                    let ws = self.row_widths(s, kids, cw, &ts);
                    kids.iter().zip(ws).map(|(k, kw)| self.height(k, kw, &ts) + k.style().mar[0] + k.style().mar[2]).fold(0.0, f32::max)
                } else {
                    let mut y = 0.0;
                    for (i, k) in kids.iter().enumerate() {
                        let kw = self.col_width(s, k, cw, &ts);
                        y += self.height(k, kw, &ts) + k.style().mar[0] + k.style().mar[2];
                        if i + 1 < kids.len() {
                            y += s.gap;
                        }
                    }
                    y
                }
            }
        };
        let h = s.h.unwrap_or(inner + s.pad[0] + s.pad[2] + s.bw[0] + s.bw[2]);
        h.max(s.min_h.unwrap_or(0.0))
    }

    /// Draw `n` with its border box at (x, y), `w` by `h` (y grows down).
    fn draw(&mut self, n: &N, x: f32, y: f32, w: f32, h: f32, ts: &TS, out: &mut Page) {
        let s = n.style();
        let ts = ts.with(s);
        if let Some(bg) = s.bg {
            out.rect(x, y, w, h, bg);
        }
        let bc = s.bc.unwrap_or(Rgb(0.0, 0.0, 0.0));
        if s.dashed {
            let [t, r, b, l] = s.bw;
            if t > 0.0 {
                out.dash(x, y + t / 2.0, x + w, y + t / 2.0, t, bc);
            }
            if b > 0.0 {
                out.dash(x, y + h - b / 2.0, x + w, y + h - b / 2.0, b, bc);
            }
            if l > 0.0 {
                out.dash(x + l / 2.0, y, x + l / 2.0, y + h, l, bc);
            }
            if r > 0.0 {
                out.dash(x + w - r / 2.0, y, x + w - r / 2.0, y + h, r, bc);
            }
        } else {
            let [t, r, b, l] = s.bw;
            if t > 0.0 {
                out.rect(x, y, w, t, bc);
            }
            if b > 0.0 {
                out.rect(x, y + h - b, w, b, bc);
            }
            if l > 0.0 {
                out.rect(x, y, l, h, bc);
            }
            if r > 0.0 {
                out.rect(x + w - r, y, r, h, bc);
            }
        }
        let cx = x + s.pad[3] + s.bw[3];
        let cy = y + s.pad[0] + s.bw[0];
        let cw = (w - s.pad[1] - s.pad[3] - s.bw[1] - s.bw[3]).max(0.0);
        let ch = (h - s.pad[0] - s.pad[2] - s.bw[0] - s.bw[2]).max(0.0);
        match n {
            N::T(_, t) => {
                let lines = self.lines(&ts, t, cw);
                let mut ly = cy;
                for l in lines {
                    let off = match ts.talign {
                        TA::Left => 0.0,
                        TA::Center => (cw - l.width) / 2.0,
                        TA::Right => cw - l.width,
                    };
                    for seg in &l.segs {
                        out.text(seg.face, ts.size, ts.color, cx + off + seg.x, ly + l.ascent, &seg.glyphs);
                    }
                    ly += l.height;
                }
            }
            N::Bars { bars, h: bh, color, .. } => {
                for (bx_, bw_) in bars {
                    out.rect(cx + bx_, cy, *bw_, *bh, *color);
                }
            }
            N::B(s, kids) => {
                if s.row {
                    let ws = self.row_widths(s, kids, cw, &ts);
                    let hs: Vec<f32> = kids.iter().zip(&ws).map(|(k, kw)| self.height(k, *kw, &ts)).collect();
                    let total: f32 = ws.iter().sum::<f32>() + kids.iter().map(|k| k.style().mar[1] + k.style().mar[3]).sum::<f32>() + s.gap * kids.len().saturating_sub(1) as f32;
                    let free = (cw - total).max(0.0);
                    let n_k = kids.len() as f32;
                    let (mut px, between) = match s.justify {
                        Just::Start => (0.0, 0.0),
                        Just::End => (free, 0.0),
                        Just::Center => (free / 2.0, 0.0),
                        Just::Between => (0.0, if n_k > 1.0 { free / (n_k - 1.0) } else { 0.0 }),
                        Just::Around => (free / n_k / 2.0, free / n_k),
                    };
                    for ((k, kw), kh) in kids.iter().zip(&ws).zip(&hs) {
                        let ks = k.style();
                        px += ks.mar[3];
                        let al = ks.align_self.or(s.align).unwrap_or(Al::Stretch);
                        let room = ch - ks.mar[0] - ks.mar[2];
                        let (ky, kh2) = match al {
                            Al::Start => (0.0, *kh),
                            Al::Center => ((room - kh) / 2.0, *kh),
                            Al::End => (room - kh, *kh),
                            Al::Stretch => (0.0, if ks.h.is_some() { *kh } else { room.max(*kh) }),
                        };
                        self.draw(k, cx + px, cy + ks.mar[0] + ky, *kw, kh2, &ts, out);
                        px += kw + ks.mar[1] + s.gap + between;
                    }
                } else {
                    let mut py = 0.0;
                    let ws: Vec<f32> = kids.iter().map(|k| self.col_width(s, k, cw, &ts)).collect();
                    let hs: Vec<f32> = kids.iter().zip(&ws).map(|(k, kw)| self.height(k, *kw, &ts)).collect();
                    let total: f32 = hs.iter().sum::<f32>() + kids.iter().map(|k| k.style().mar[0] + k.style().mar[2]).sum::<f32>() + s.gap * kids.len().saturating_sub(1) as f32;
                    let mut free = (ch - total).max(0.0);
                    let mut hs = hs;
                    let grow: f32 = kids.iter().map(|k| k.style().flex).sum();
                    if grow > 0.0 && free > 0.0 {
                        for (h, k) in hs.iter_mut().zip(kids) {
                            *h += free * k.style().flex / grow;
                        }
                        free = 0.0;
                    }
                    match s.justify {
                        Just::End => py = free,
                        Just::Center => py = free / 2.0,
                        _ => {}
                    }
                    let between = if s.justify == Just::Between && kids.len() > 1 { free / (kids.len() - 1) as f32 } else { 0.0 };
                    for ((k, kw), kh) in kids.iter().zip(&ws).zip(&hs) {
                        let ks = k.style();
                        py += ks.mar[0];
                        let al = ks.align_self.or(s.align).unwrap_or(Al::Stretch);
                        let room = cw - ks.mar[1] - ks.mar[3];
                        let kx = match al {
                            Al::Start | Al::Stretch => 0.0,
                            Al::Center => (room - kw) / 2.0,
                            Al::End => room - kw,
                        };
                        self.draw(k, cx + ks.mar[3] + kx, cy + py, *kw, *kh, &ts, out);
                        py += kh + ks.mar[2] + s.gap + between;
                    }
                }
            }
        }
    }
}

/// One page's drawing operations, in page coordinates (y down from the top).
struct Page {
    w: f32,
    h: f32,
    ops: String,
    used: BTreeMap<usize, BTreeMap<u16, String>>,
}

impl Page {
    fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, c: Rgb) {
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        let _ = writeln!(self.ops, "{:.3} {:.3} {:.3} rg {:.2} {:.2} {:.2} {:.2} re f", c.0, c.1, c.2, x, self.h - y - h, w, h);
    }
    fn dash(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, lw: f32, c: Rgb) {
        let _ = writeln!(
            self.ops,
            "q {:.3} {:.3} {:.3} RG {:.2} w [{:.2} {:.2}] 0 d {:.2} {:.2} m {:.2} {:.2} l S Q",
            c.0,
            c.1,
            c.2,
            lw,
            lw * 3.0,
            lw * 3.0,
            x1,
            self.h - y1,
            x2,
            self.h - y2
        );
    }
    /// One run of glyphs as react-pdf's `_renderGlyphs` writes it: glyphs with no advance
    /// change grouped in one TJ string, a glyph whose advance differs from its width (kerning,
    /// letter spacing) closing its string with the difference, and a glyph with an offset drawn
    /// alone after a `Tm` (react-pdf scales that offset by size / 1000 a second time; copied).
    fn text(&mut self, face: usize, size: f32, c: Rgb, x: f32, baseline: f32, glyphs: &[G]) {
        if glyphs.is_empty() {
            return;
        }
        let used = self.used.entry(face).or_default();
        let y = self.h - baseline;
        let k = 1000.0 / size;
        let mut x = x;
        let mut ops = String::new();
        let _ = write!(ops, "BT {:.3} {:.3} {:.3} rg /F{face} {size:.2} Tf 1 0 0 1 {x:.3} {y:.3} Tm", c.0, c.1, c.2);
        let mut cmds: Vec<String> = Vec::new();
        let mut hexs = String::new();
        let flush = |ops: &mut String, cmds: &mut Vec<String>, hexs: &mut String| {
            if !hexs.is_empty() {
                cmds.push(format!("<{hexs}> 0"));
                hexs.clear();
            }
            if !cmds.is_empty() {
                let _ = write!(ops, " [{}] TJ", cmds.join(" "));
                cmds.clear();
            }
        };
        let mut had_offset = false;
        for g in glyphs {
            used.entry(g.gid).or_insert_with(|| g.text.clone());
            let delta = (g.adv - g.width) * k;
            if g.off.0 != 0.0 || g.off.1 != 0.0 {
                flush(&mut ops, &mut cmds, &mut hexs);
                let s = size / 1000.0;
                let _ = write!(ops, " 1 0 0 1 {:.3} {:.3} Tm", x + g.off.0 * s, y + g.off.1 * s);
                let _ = write!(ops, " [<{:04X}> {:.3}] TJ", g.gid, -delta);
                had_offset = true;
            } else {
                if had_offset {
                    let _ = write!(ops, " 1 0 0 1 {x:.3} {y:.3} Tm");
                    had_offset = false;
                }
                let _ = write!(hexs, "{:04X}", g.gid);
                if delta.abs() > 1e-4 {
                    cmds.push(format!("<{hexs}> {:.3}", -delta));
                    hexs.clear();
                }
            }
            x += g.adv;
        }
        flush(&mut ops, &mut cmds, &mut hexs);
        let _ = writeln!(self.ops, "{ops} ET");
    }
}

/// Paper sizes react-pdf knows, in points.
pub(super) fn paper(name: &str) -> Option<(f32, f32)> {
    Some(match name.to_ascii_uppercase().as_str() {
        "A4" => (595.28, 841.89),
        "A5" => (419.53, 595.28),
        "A6" => (297.64, 419.53),
        "LETTER" => (612.0, 792.0),
        "LEGAL" => (612.0, 1008.0),
        _ => return None,
    })
}

/// One `<Page>`: its size, padding, page style (text defaults) and children in a column.
pub(super) struct PageSpec {
    pub size: (f32, f32),
    pub style: S,
    pub kids: Vec<N>,
    /// `position: 'absolute'` children, drawn after the flow.
    pub abs: Vec<Abs>,
}

/// An absolutely placed child: `left`, its width, and `top` or `bottom` (page edges).
pub(super) struct Abs {
    pub left: f32,
    pub width: f32,
    pub top: Option<f32>,
    pub bottom: Option<f32>,
    pub node: N,
}

/// A page with no absolute children.
pub(super) fn page(size: (f32, f32), style: S, kids: Vec<N>) -> PageSpec {
    PageSpec { size, style, kids, abs: vec![] }
}

/// The document's font stack: the body family, then Noto Devanagari (`fontStack`); Noto Sans
/// SC follows when the text has CJK (`render` looks at every text node, `render_cjk` is told).
pub(super) fn stack(body: Family) -> [Family; 2] {
    [body, Family::Devanagari]
}

fn node_text(n: &N, out: &mut String) {
    match n {
        N::T(_, t) => out.push_str(t),
        N::B(_, kids) => kids.iter().for_each(|k| node_text(k, out)),
        N::Bars { .. } => {}
    }
}

/// The width of `text` on one line in points, shaped through the faces of `fams` at `weight`
/// (the first face with each character, as textkit picks them); None when no face of the
/// stack has one of its characters.
pub(super) fn text_width(fams: &[Family], weight: u16, size: f32, text: &str) -> Option<f32> {
    let f = fonts()?;
    let faces: Vec<usize> = fams.iter().filter_map(|fam| f.face(*fam, weight)).collect();
    if text.chars().any(|c| !faces.iter().any(|fi| f.fonts[*fi].glyph(c) != 0)) {
        return None;
    }
    let fam = [fams.first().copied().unwrap_or(Family::Inter), fams.get(1).copied().unwrap_or(Family::Devanagari)];
    let mut cx = Ctx { f, cjk: fams.contains(&Family::Cjk), cache: HashMap::new() };
    let ts = TS { fam, size, weight, color: Rgb(0.0, 0.0, 0.0), talign: TA::Left, ls: 0.0, upper: false, lh: None, mono: false };
    Some(cx.shape(&ts, text).iter().map(|g| g.adv).sum())
}

/// Lays out and writes the pages. `Err` when the fonts are missing or a page's content would not
/// fit on it with a margin to spare (react-pdf would break the page; that stays in TS). Noto Sans
/// SC joins the stack when any text node has CJK.
pub(super) fn render(fam: [Family; 2], pages: &[PageSpec]) -> Result<Vec<u8>, String> {
    let mut all = String::new();
    for p in pages {
        p.kids.iter().for_each(|k| node_text(k, &mut all));
        p.abs.iter().for_each(|a| node_text(&a.node, &mut all));
    }
    render_cjk(fam, has_cjk(&all), pages)
}

/// `render` with the CJK choice made by the caller (`fontStack(font, text)` over a given text).
pub(super) fn render_cjk(fam: [Family; 2], cjk: bool, pages: &[PageSpec]) -> Result<Vec<u8>, String> {
    let f = fonts().ok_or("invoice fonts not found (set INVOICE_FONTS_DIR)")?;
    let mut cx = Ctx { f, cjk, cache: HashMap::new() };
    let base = TS { fam, size: 12.0, weight: 400, color: Rgb(0.0, 0.0, 0.0), talign: TA::Left, ls: 0.0, upper: false, lh: None, mono: false };
    let mut out: Vec<Page> = Vec::new();
    for p in pages {
        let root = N::B(p.style.clone(), p.kids.clone());
        let (w, h) = p.size;
        let s = &p.style;
        let need = cx.height(&root, w, &base);
        // react-pdf breaks the page when the content passes the bottom padding; keep 6% spare
        // so a slightly different line height never hides a break TS makes.
        let inner = h - s.pad[0] - s.pad[2];
        let content = need - s.pad[0] - s.pad[2];
        if content > inner * 0.94 {
            return Err(format!("content {content:.0}pt tall on a {inner:.0}pt page (react-pdf would break it)"));
        }
        let mut page = Page { w, h, ops: String::new(), used: BTreeMap::new() };
        cx.draw(&root, 0.0, 0.0, w, h, &base, &mut page);
        let pts = base.with(s);
        for a in &p.abs {
            let ah = cx.height(&a.node, a.width, &pts);
            let y = match (a.top, a.bottom) {
                (Some(t), _) => t,
                (None, Some(b)) => h - b - ah,
                (None, None) => s.pad[0],
            };
            cx.draw(&a.node, a.left, y, a.width, ah, &pts, &mut page);
        }
        out.push(page);
    }
    write_pdf(f, &out)
}

fn write_pdf(f: &Fonts, pages: &[Page]) -> Result<Vec<u8>, String> {
    use lopdf::{Dictionary, Document, Object, Stream, StringFormat};
    let name = |s: &str| Object::Name(s.as_bytes().to_vec());
    let deflate = |b: &[u8]| -> Vec<u8> {
        use std::io::Write;
        let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        let _ = e.write_all(b);
        e.finish().unwrap_or_default()
    };
    let stream = |mut d: Dictionary, raw: &[u8]| -> Stream {
        let z = deflate(raw);
        d.set("Filter", Object::Name(b"FlateDecode".to_vec()));
        d.set("Length", Object::Integer(z.len() as i64));
        Stream::new(d, z)
    };
    let mut doc = Document::with_version("1.4");
    let pages_id = doc.new_object_id();
    // Every face any page used, with the glyphs it needs.
    let mut used: BTreeMap<usize, BTreeMap<u16, String>> = BTreeMap::new();
    for p in pages {
        for (fi, g) in &p.used {
            let e = used.entry(*fi).or_default();
            for (gid, c) in g {
                e.entry(*gid).or_insert_with(|| c.clone());
            }
        }
    }
    let mut font_res = Dictionary::new();
    for (n, (fi, glyphs)) in used.iter().enumerate() {
        let font = &f.fonts[*fi];
        let tag: String = (0..6).map(|i| (b'A' + ((n * 7 + i * 3) % 26) as u8) as char).collect();
        let base = format!("{tag}+{}", font.name);
        let gids: BTreeSet<u16> = glyphs.keys().copied().collect();
        let program = font.subset(&gids);
        let mut fd = Dictionary::new();
        fd.set("Length1", Object::Integer(program.len() as i64));
        let file_id = doc.add_object(stream(fd, &program));
        let scale = 1000.0 / font.upm;
        let mut desc = Dictionary::new();
        desc.set("Type", name("FontDescriptor"));
        desc.set("FontName", name(&base));
        desc.set("Flags", Object::Integer(32));
        desc.set("FontBBox", Object::Array(font.bbox.iter().map(|v| Object::Integer((*v as f32 * scale) as i64)).collect()));
        desc.set("ItalicAngle", Object::Integer(0));
        desc.set("Ascent", Object::Integer((font.ascent * scale) as i64));
        desc.set("Descent", Object::Integer((font.descent * scale) as i64));
        desc.set("CapHeight", Object::Integer((font.ascent * scale) as i64));
        desc.set("StemV", Object::Integer(80));
        desc.set("FontFile2", Object::Reference(file_id));
        let desc_id = doc.add_object(desc);
        let mut w = Vec::new();
        for g in &gids {
            w.push(Object::Integer(*g as i64));
            w.push(Object::Array(vec![Object::Integer((font.advance(*g) * scale).round() as i64)]));
        }
        let mut info = Dictionary::new();
        info.set("Registry", Object::String(b"Adobe".to_vec(), StringFormat::Literal));
        info.set("Ordering", Object::String(b"Identity".to_vec(), StringFormat::Literal));
        info.set("Supplement", Object::Integer(0));
        let mut cid = Dictionary::new();
        cid.set("Type", name("Font"));
        cid.set("Subtype", name("CIDFontType2"));
        cid.set("BaseFont", name(&base));
        cid.set("CIDSystemInfo", Object::Dictionary(info));
        cid.set("FontDescriptor", Object::Reference(desc_id));
        cid.set("DW", Object::Integer(1000));
        cid.set("W", Object::Array(w));
        cid.set("CIDToGIDMap", name("Identity"));
        let cid_id = doc.add_object(cid);
        let cmap = to_unicode(glyphs);
        let cmap_id = doc.add_object(stream(Dictionary::new(), cmap.as_bytes()));
        let mut t0 = Dictionary::new();
        t0.set("Type", name("Font"));
        t0.set("Subtype", name("Type0"));
        t0.set("BaseFont", name(&base));
        t0.set("Encoding", name("Identity-H"));
        t0.set("DescendantFonts", Object::Array(vec![Object::Reference(cid_id)]));
        t0.set("ToUnicode", Object::Reference(cmap_id));
        let t0_id = doc.add_object(t0);
        font_res.set(format!("F{fi}"), Object::Reference(t0_id));
    }
    let mut res = Dictionary::new();
    res.set("Font", Object::Dictionary(font_res));
    let res_id = doc.add_object(res);
    let mut kids = Vec::new();
    for p in pages {
        let content_id = doc.add_object(stream(Dictionary::new(), p.ops.as_bytes()));
        let mut d = Dictionary::new();
        d.set("Type", name("Page"));
        d.set("Parent", Object::Reference(pages_id));
        d.set("MediaBox", Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Real(p.w as f64), Object::Real(p.h as f64)]));
        d.set("Contents", Object::Reference(content_id));
        d.set("Resources", Object::Reference(res_id));
        kids.push(Object::Reference(doc.add_object(d)));
    }
    let mut tree = Dictionary::new();
    tree.set("Type", name("Pages"));
    tree.set("Count", Object::Integer(kids.len() as i64));
    tree.set("Kids", Object::Array(kids));
    doc.objects.insert(pages_id, Object::Dictionary(tree));
    let mut cat = Dictionary::new();
    cat.set("Type", name("Catalog"));
    cat.set("Pages", Object::Reference(pages_id));
    let cat_id = doc.add_object(cat);
    doc.trailer.set("Root", Object::Reference(cat_id));
    let mut info = Dictionary::new();
    info.set("Producer", Object::String(b"Commerce".to_vec(), StringFormat::Literal));
    let info_id = doc.add_object(info);
    doc.trailer.set("Info", Object::Reference(info_id));
    let mut buf = Vec::new();
    doc.save_to(&mut buf).map_err(|e| format!("pdf save: {e}"))?;
    Ok(buf)
}

/// The ToUnicode CMap: each glyph back to the character it was drawn for.
fn to_unicode(glyphs: &BTreeMap<u16, String>) -> String {
    let mut s = String::from(
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n",
    );
    let list: Vec<(&u16, &String)> = glyphs.iter().collect();
    for chunk in list.chunks(100) {
        let _ = writeln!(s, "{} beginbfchar", chunk.len());
        for (g, c) in chunk {
            let hexs: String = c.encode_utf16().map(|x| format!("{x:04X}")).collect();
            let _ = writeln!(s, "<{g:04X}> <{hexs}>");
        }
        s.push_str("endbfchar\n");
    }
    s.push_str("endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n");
    s
}

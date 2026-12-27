//! Drawing the react-pdf documents in Rust: a small box-and-text layout (the parts of flexbox
//! the TS templates use: columns, rows, flex, % widths, padding, margins, gaps, borders,
//! backgrounds, justify/align) and a PDF writer on lopdf with the invoice fonts (pdf_font.rs)
//! embedded as subset CID fonts with a ToUnicode map, so text reads back like react-pdf's.
//!
//! What parity compares is each page's text and the page count, so every text node is drawn in
//! tree order, one string per line run, like react-pdf. Content taller than its page breaks onto
//! more pages the way react-pdf 4 (@react-pdf/layout 5.2 `resolvePagination`) breaks it: the page
//! laid out at its natural height, `splitNodes` against the bottom padding, `fixed` nodes on
//! every page, `wrap={false}` nodes moved whole, `break`, `minPresenceAhead`, texts split at a
//! line with 2 orphans / 2 widows, a split box losing its bottom (and the rest its top)
//! padding, border and margin, and `render` texts given the page number and the page count. A
//! break decided within `TIGHT` points of the edge refuses (`Err`): a hair of line-height
//! difference could flip it, so the caller hands the document back to TS.
//! Lines break like textkit's `linebreaker` (Knuth & Plass, pdf_linebreak.rs), so paragraphs
//! wrap, and pages break, where they do in TS.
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
    /// `wrap={false}`: never split between pages, moved whole to the next one.
    pub nowrap: bool,
    /// `fixed`: drawn on every page.
    pub fixed: bool,
    /// `break`: starts on a new page.
    pub brk: bool,
    /// `minPresenceAhead`.
    pub presence: f32,
    /// `render={({ pageNumber, totalPages }) => ..}`: `{{page}}` and `{{pages}}` in the text are
    /// filled per page (`undefined` for the count while pages are still being broken, as in TS).
    pub dynamic: bool,
    /// A text split between pages: the range of its lines drawn here.
    pub lines: Option<(usize, usize)>,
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
    /// `wrap={false}`.
    pub fn nowrap(mut self) -> S {
        self.nowrap = true;
        self
    }
    /// `wrap={cond}`.
    pub fn wrap_if(mut self, wrap: bool) -> S {
        self.nowrap = !wrap;
        self
    }
    pub fn fixed(mut self) -> S {
        self.fixed = true;
        self
    }
    /// `break={cond}`.
    pub fn brk(mut self, b: bool) -> S {
        self.brk = b;
        self
    }
    pub fn presence(mut self, v: f32) -> S {
        self.presence = v;
        self
    }
    /// A `render` text: `{{page}}` / `{{pages}}` stand for `pageNumber` / `totalPages`.
    pub fn dynamic(mut self) -> S {
        self.dynamic = true;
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
    fn style_mut(&mut self) -> &mut S {
        match self {
            N::B(s, _) | N::T(s, _) => s,
            N::Bars { s, .. } => s,
        }
    }
}

/// A break decided closer than this (points) to its edge refuses: float rounding (yoga's f32,
/// textkit's f64) could flip it. Checked against react-pdf on 16 long invoices, slips and a
/// Hindi challan (identical page texts), so the layout itself is trusted to this margin.
const TIGHT: f32 = 0.05;
/// `TIGHT`; tests may set `PDF_TIGHT` (0 turns the check off to compare with react-pdf).
fn tight_limit() -> f32 {
    #[cfg(test)]
    if let Some(v) = std::env::var("PDF_TIGHT").ok().and_then(|v| v.parse().ok()) {
        return v;
    }
    TIGHT
}
/// More pages than this from one `<Page>` refuses (a runaway split).
const MAX_PAGES: usize = 400;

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
    /// The line height in points: `transformLineHeight` turns a unitless value into points with
    /// the font size of the node that sets it, and children inherit the points.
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
            lh: s.lh.map(|m| m * s.size.unwrap_or(self.size)).or(self.lh),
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

/// The script a glyph's text is in, as textkit's `scriptItemizer` splits runs: None for
/// characters of no script (spaces, digits, punctuation), which stay in the run before them.
fn script_of(text: &str) -> Option<u32> {
    let c = text.chars().next()?;
    if !c.is_alphabetic() && !matches!(c as u32, 0x900..=0x97F) {
        return None;
    }
    let u = c as u32;
    Some(match u {
        0..=0x24F | 0x1E00..=0x1EFF => 1,
        0x370..=0x3FF => 2,
        0x400..=0x52F => 3,
        0x900..=0x97F | 0xA8E0..=0xA8FF => 4,
        0x2E80..=0x9FFF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF => 5,
        _ => 0x10000 + (u >> 7),
    })
}

/// `wrapWords`: the paragraph's glyphs split into runs of one face and one script, each run
/// into words and runs of spaces.
fn syllables(gl: &[G]) -> Vec<super::pdf_linebreak::Syl> {
    let mut out: Vec<super::pdf_linebreak::Syl> = Vec::new();
    let mut run_face = usize::MAX;
    let mut run_script: Option<u32> = None;
    let mut prev_space: Option<bool> = None;
    for (i, g) in gl.iter().enumerate() {
        let sc = script_of(&g.text);
        let mut new_run = g.face != run_face;
        if let Some(s) = sc {
            if run_script.is_some_and(|r| r != s) {
                new_run = true;
            }
            run_script = Some(s);
        }
        if g.face != run_face {
            run_face = g.face;
        }
        let same = !new_run && prev_space == Some(g.space);
        if same {
            if let Some(last) = out.last_mut() {
                last.w += g.adv as f64;
                last.end = i + 1;
                if g.space && g.brk {
                    last.one_space = false;
                }
            }
        } else {
            out.push(super::pdf_linebreak::Syl { space: g.space, one_space: g.space, w: g.adv as f64, end: i + 1 });
        }
        prev_space = Some(g.space);
    }
    out
}

struct Ctx<'a> {
    f: &'a Fonts,
    /// `fontStack` added Noto Sans SC.
    cjk: bool,
    cache: HashMap<(String, u32, u16, u32, bool, bool), Vec<G>>,
    /// The page a `render` text is drawn on, and the page count once it is known.
    page_no: usize,
    total: Option<usize>,
    /// The closest any break decision came to its edge.
    tight: f32,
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
        // textkit: a run with a lineHeight is that tall (`height(run)`), the baseline one ascent
        // below the line's top either way.
        (ts.lh.unwrap_or(h), asc)
    }

    /// The text broken into lines of `width` as textkit breaks them: paragraphs at `\n`
    /// (`splitParagraphs`: a text ending in `\n` has no empty last paragraph, an empty one in
    /// between is an empty line), each paragraph through pdf_linebreak.rs (Knuth & Plass on the
    /// shaped advances). A word wider than the line overflows it, as in textkit.
    fn lines(&mut self, ts: &TS, text: &str, width: f32) -> Vec<Line> {
        let mut out = Vec::new();
        if text.is_empty() {
            return out;
        }
        let body = text.strip_suffix('\n').unwrap_or(text);
        for para in body.split('\n') {
            let gl = self.shape(ts, para);
            let syls = syllables(&gl);
            let nodes = super::pdf_linebreak::nodes(&syls);
            let mut start = 0;
            for b in super::pdf_linebreak::breaks(&nodes, width as f64) {
                let (end, hyphen) = super::pdf_linebreak::line_end(&nodes, b);
                let end = end.clamp(start, gl.len());
                let mut line: Vec<G> = gl[start..end].to_vec();
                if hyphen {
                    line.extend(self.shape(ts, "-"));
                }
                out.push(self.make_line(ts, &line));
                start = end;
            }
            out.push(self.make_line(ts, &gl[start.min(gl.len())..]));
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

    /// A `render` text filled for the page being laid out.
    fn text_of(&self, s: &S, t: &str) -> String {
        if !s.dynamic {
            return t.to_string();
        }
        let total = self.total.map_or_else(|| "undefined".to_string(), |n| n.to_string());
        t.replace("{{pages}}", &total).replace("{{page}}", &self.page_no.to_string())
    }

    /// A text node's lines at content width `cw`: its own range when it was split.
    fn text_lines(&mut self, s: &S, ts: &TS, t: &str, cw: f32) -> Vec<Line> {
        let t = self.text_of(s, t);
        let mut all = self.lines(ts, &t, cw);
        if let Some((a, b)) = s.lines {
            let n = all.len();
            let a = a.min(n);
            all.truncate(b.clamp(a, n));
            all.drain(..a);
        }
        all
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
            N::T(s, t) => {
                let t = self.text_of(s, t);
                self.text_max(&ts, &t) + edge
            }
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
            N::T(s, t) => self.text_lines(s, &ts, t, cw).iter().map(|l| l.height).sum(),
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

    /// Where each child of a box `w` by `h` goes: (x, y, width, height) of its border box from
    /// the box's own top left (yoga's `box`). Texts and bars have none.
    fn kid_boxes(&mut self, n: &N, w: f32, h: f32, ts: &TS) -> Vec<[f32; 4]> {
        let N::B(s, kids) = n else { return vec![] };
        let ts = ts.with(s);
        let cx = s.pad[3] + s.bw[3];
        let cy = s.pad[0] + s.bw[0];
        let cw = (w - s.pad[1] - s.pad[3] - s.bw[1] - s.bw[3]).max(0.0);
        let ch = (h - s.pad[0] - s.pad[2] - s.bw[0] - s.bw[2]).max(0.0);
        let mut out = Vec::with_capacity(kids.len());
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
                out.push([cx + px, cy + ks.mar[0] + ky, *kw, kh2]);
                px += kw + ks.mar[1] + s.gap + between;
            }
        } else {
            let mut py = 0.0;
            let ws: Vec<f32> = kids.iter().map(|k| self.col_width(s, k, cw, &ts)).collect();
            let mut hs: Vec<f32> = kids.iter().zip(&ws).map(|(k, kw)| self.height(k, *kw, &ts)).collect();
            let total: f32 = hs.iter().sum::<f32>() + kids.iter().map(|k| k.style().mar[0] + k.style().mar[2]).sum::<f32>() + s.gap * kids.len().saturating_sub(1) as f32;
            let mut free = (ch - total).max(0.0);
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
                out.push([cx + ks.mar[3] + kx, cy + py, *kw, *kh]);
                py += kh + ks.mar[2] + s.gap + between;
            }
        }
        out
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
        match n {
            N::T(s, t) => {
                let lines = self.text_lines(s, &ts, t, cw);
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
            N::B(_, kids) => {
                let boxes = self.kid_boxes(n, w, h, &ts);
                for (k, [kx, ky, kw, kh]) in kids.iter().zip(boxes) {
                    self.draw(k, x + kx, y + ky, kw, kh, &ts, out);
                }
            }
        }
    }

    fn near(&mut self, d: f32) {
        self.tight = self.tight.min(d.abs());
    }

    /// `splitNodes(height, contentArea, nodes)`: which of `kids` (laid out at `boxes`, tops from
    /// their parent's top) stay above `height` and which go on the next page.
    fn split_nodes(&mut self, height: f32, area: f32, kids: &[N], boxes: &[[f32; 4]], ts: &TS) -> (Vec<N>, Vec<N>) {
        let mut cur: Vec<N> = Vec::new();
        let mut next: Vec<N> = Vec::new();
        for (i, child) in kids.iter().enumerate() {
            let [_, top, kw, kh] = boxes.get(i).copied().unwrap_or_default();
            let cs = child.style();
            let rest = &kids[i + 1..];
            let fixed_rest = || rest.iter().filter(|k| k.style().fixed).cloned().collect::<Vec<N>>();
            if cs.fixed {
                cur.push(child.clone());
                next.push(child.clone());
                continue;
            }
            self.near(height - top);
            self.near(height - top - kh);
            let outside = height <= top;
            let split = height + 0.001 < top + kh;
            let can_wrap = !cs.nowrap && !matches!(child, N::Bars { .. });
            let fits = kh <= area;
            // `shouldBreak`.
            let over = height < top + kh;
            let improves = cur.iter().any(|k| !k.style().fixed);
            let mut end = top + kh + cs.mar[2] + cs.presence;
            let future = rest.iter().zip(boxes.get(i + 1..).unwrap_or(&[])).filter(|(k, _)| !k.style().fixed).map(|(_, b)| b[1] + b[3]).reduce(f32::max);
            if let Some(f) = future {
                end = end.min(f);
            }
            if !over && improves && !outside {
                self.near(end - height);
            }
            let brk = cs.brk || (over && !can_wrap) || (!over && end > height && improves);
            if outside {
                next.push(child.clone());
                continue;
            }
            if !fits && !can_wrap {
                cur.push(child.clone());
                next.extend(rest.iter().cloned());
                break;
            }
            if brk {
                cur.extend(fixed_rest());
                let mut moved = child.clone();
                let ms = moved.style_mut();
                ms.nowrap = false;
                ms.brk = false;
                next.push(moved);
                next.extend(rest.iter().cloned());
                break;
            }
            if split {
                let (c, n) = self.split(child, height, top, kw, kh, area, ts);
                if matches!(child, N::B(_, k) if !k.is_empty()) && matches!(&c, N::B(_, k) if k.is_empty()) {
                    if cur.is_empty() {
                        cur.push(child.clone());
                        cur.extend(fixed_rest());
                    } else {
                        cur.extend(fixed_rest());
                        next.push(child.clone());
                    }
                    next.extend(rest.iter().cloned());
                    break;
                }
                cur.push(c);
                next.push(n);
                continue;
            }
            cur.push(child.clone());
        }
        (cur, next)
    }

    /// `split`: a text at a line (`splitText`), a box around its children (`splitView`).
    #[allow(clippy::too_many_arguments)]
    fn split(&mut self, node: &N, height: f32, top: f32, w: f32, h: f32, area: f32, ts: &TS) -> (N, N) {
        match node {
            N::T(s, t) => {
                let tts = ts.with(s);
                let cw = (w - s.pad[1] - s.pad[3] - s.bw[1] - s.bw[3]).max(0.0);
                let whole = S { lines: None, ..s.clone() };
                let all = self.text_lines(&whole, &tts, t, cw);
                let (a, b) = s.lines.unwrap_or((0, all.len()));
                let b = b.min(all.len());
                let a = a.min(b);
                let lines = &all[a..b];
                let count = lines.len();
                // `lineIndexAtHeight(node, height - top)`.
                let avail = height - top;
                let mut sliced = count;
                let mut acc = 0.0;
                let mut gaps = Vec::with_capacity(count);
                for (i, l) in lines.iter().enumerate() {
                    let bottom = acc + l.height;
                    gaps.push(avail - bottom);
                    if bottom > avail {
                        sliced = i;
                        break;
                    }
                    acc = bottom;
                }
                gaps.into_iter().for_each(|g| self.near(g));
                // `getLineBreak` with 2 orphans and 2 widows.
                let k = if sliced == 0 {
                    0
                } else if count < 2 {
                    count
                } else if sliced < 2 || count < 4 {
                    0
                } else if count == 4 {
                    2
                } else if count - sliced < 2 {
                    count - 2
                } else {
                    sliced
                };
                let mut c = s.clone();
                c.mar[2] = 0.0;
                c.pad[2] = 0.0;
                c.bw[2] = 0.0;
                c.lines = Some((a, a + k));
                let mut nx = s.clone();
                nx.mar[0] = 0.0;
                nx.pad[0] = 0.0;
                nx.bw[0] = 0.0;
                nx.lines = Some((a + k, b));
                (N::T(c, t.clone()), N::T(nx, t.clone()))
            }
            N::B(s, kids) => {
                // `splitNode`.
                let mut c = s.clone();
                c.mar[2] = 0.0;
                c.pad[2] = 0.0;
                c.bw[2] = 0.0;
                c.h = Some(height - top);
                let mut nx = s.clone();
                nx.mar[0] = 0.0;
                nx.pad[0] = 0.0;
                nx.bw[0] = 0.0;
                if s.h.is_some() {
                    let nh = h - (height - top);
                    if nh != 0.0 && !nh.is_nan() {
                        nx.h = Some(nh);
                    }
                }
                let boxes = self.kid_boxes(node, w, h, ts);
                let kts = ts.with(s);
                let (ck, nk) = self.split_nodes(height - top, area, kids, &boxes, &kts);
                (N::B(c, ck), N::B(nx, nk))
            }
            N::Bars { .. } => (node.clone(), node.clone()),
        }
    }

    /// `paginate`: one `<Page>`'s flow children broken into pages (each page's children).
    fn paginate(&mut self, p: &PageSpec, base: &TS, first_no: usize) -> Result<Vec<Vec<N>>, String> {
        let (w, h) = p.size;
        let s = &p.style;
        let wrap_area = h - s.pad[2];
        let area = h - s.pad[0] - s.pad[2];
        let pts = base.with(s);
        let mut kids = p.kids.clone();
        let mut out: Vec<Vec<N>> = Vec::new();
        loop {
            self.page_no = first_no + out.len();
            self.total = None;
            // Laid out at its natural height (the page box has no height until it is split).
            let root = N::B(s.clone(), kids);
            let natural = self.height(&root, w, base);
            let boxes = self.kid_boxes(&root, w, natural, base);
            let N::B(_, now) = root else { unreachable!() };
            let (cur, next) = self.split_nodes(wrap_area, area, &now, &boxes, &pts);
            out.push(cur);
            if next.is_empty() || next.iter().all(|k| k.style().fixed) {
                return Ok(out);
            }
            if out.len() >= MAX_PAGES {
                return Err(format!("more than {MAX_PAGES} pages"));
            }
            kids = next;
        }
    }
}

/// One page's drawing operations, in page coordinates (y down from the top).
struct Page {
    w: f32,
    h: f32,
    ops: String,
    used: BTreeMap<usize, BTreeMap<u16, String>>,
    /// The page's text runs in drawing order (what a text extractor reads), for the tests.
    #[cfg(test)]
    text: Vec<String>,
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
        #[cfg(test)]
        self.text.push(glyphs.iter().map(|g| g.text.as_str()).collect());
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
    let mut cx = Ctx { f, cjk: fams.contains(&Family::Cjk), cache: HashMap::new(), page_no: 1, total: None, tight: f32::MAX };
    let ts = TS { fam, size, weight, color: Rgb(0.0, 0.0, 0.0), talign: TA::Left, ls: 0.0, upper: false, lh: None, mono: false };
    Some(cx.shape(&ts, text).iter().map(|g| g.adv).sum())
}

/// Lays out and writes the pages, breaking each `<Page>` whose content runs past it the way
/// react-pdf does. `Err` when the fonts are missing or a break is too close to call (the caller
/// hands back). Noto Sans SC joins the stack when any text node has CJK.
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
    let out = lay_out(f, cjk, fam, pages)?;
    write_pdf(f, &out)
}

/// The drawn pages: `resolvePagination` (each `<Page>` broken, page numbers counted across the
/// document), then each page drawn at its full height, its absolute children last (`fixed`
/// ones on every page it broke into, the rest on its first).
fn lay_out(f: &Fonts, cjk: bool, fam: [Family; 2], pages: &[PageSpec]) -> Result<Vec<Page>, String> {
    let mut cx = Ctx { f, cjk, cache: HashMap::new(), page_no: 1, total: None, tight: f32::MAX };
    let base = TS { fam, size: 12.0, weight: 400, color: Rgb(0.0, 0.0, 0.0), talign: TA::Left, ls: 0.0, upper: false, lh: None, mono: false };
    let mut laid: Vec<(usize, Vec<N>)> = Vec::new();
    for (pi, p) in pages.iter().enumerate() {
        if p.kids.is_empty() {
            laid.push((pi, vec![]));
            continue;
        }
        let first = laid.len() + 1;
        for kids in cx.paginate(p, &base, first)? {
            laid.push((pi, kids));
        }
    }
    if cx.tight < tight_limit() {
        return Err(format!("a page break {:.2}pt from where it is decided (react-pdf could break it the other way)", cx.tight));
    }
    cx.total = Some(laid.len());
    let mut out: Vec<Page> = Vec::with_capacity(laid.len());
    for (i, (pi, kids)) in laid.iter().enumerate() {
        let p = &pages[*pi];
        let first_of_spec = i == 0 || laid[i - 1].0 != *pi;
        cx.page_no = i + 1;
        let (w, h) = p.size;
        let s = &p.style;
        let root = N::B(s.clone(), kids.clone());
        let mut page = Page {
            w,
            h,
            ops: String::new(),
            used: BTreeMap::new(),
            #[cfg(test)]
            text: Vec::new(),
        };
        cx.draw(&root, 0.0, 0.0, w, h, &base, &mut page);
        let pts = base.with(s);
        for a in &p.abs {
            if !first_of_spec && !a.node.style().fixed {
                continue;
            }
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
    Ok(out)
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

/// Each drawn page's text runs (one string per line run, in drawing order).
#[cfg(test)]
pub(super) fn page_texts(fam: [Family; 2], pages: &[PageSpec]) -> Result<Vec<Vec<String>>, String> {
    let f = fonts().ok_or("invoice fonts not found")?;
    let mut all = String::new();
    for p in pages {
        p.kids.iter().for_each(|k| node_text(k, &mut all));
    }
    Ok(lay_out(f, has_cjk(&all), fam, pages)?.into_iter().map(|p| p.text).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a4(kids: Vec<N>) -> PageSpec {
        page((595.28, 841.89), st().pad(24.0).size(8.0), kids)
    }

    fn joined(p: &[String]) -> String {
        p.join("|")
    }

    #[test]
    fn short_content_stays_on_one_page() {
        let pages = page_texts(stack(Family::Inter), &[a4(vec![tx(st(), "Hello"), tx(st(), "World")])]).unwrap();
        assert_eq!(pages.len(), 1);
        assert_eq!(joined(&pages[0]), "Hello|World");
    }

    #[test]
    fn rows_break_with_a_fixed_header_and_unsplit_rows() {
        let mut table = vec![bx(st().row().fixed().pad2(5.0, 6.0), vec![tx(st().wp(50.0), "HEAD"), tx(st().wp(50.0), "AMT")])];
        for i in 0..80 {
            table.push(bx(st().row().nowrap().pad2(5.0, 6.0), vec![tx(st().wp(50.0), format!("Row {i}")), tx(st().wp(50.0), format!("A{i}"))]));
        }
        let kids = vec![tx(st().size(18.0), "Title"), bx(st().mt(14.0).flex(1.0), table), bx(st().nowrap().mt(10.0), vec![tx(st(), "Total"), tx(st(), "Words")])];
        let pages = page_texts(stack(Family::Inter), &[a4(kids)]).unwrap();
        assert!(pages.len() >= 2, "{} pages", pages.len());
        // The header on every page, each row once and whole, in order; the totals at the end.
        let mut rows = vec![];
        for p in &pages {
            let head = p.iter().position(|t| t == "HEAD");
            assert!(head.is_some(), "header missing: {p:?}");
            for (k, t) in p.iter().enumerate() {
                if let Some(n) = t.strip_prefix("Row ") {
                    assert_eq!(p.get(k + 1).map(String::as_str), Some(format!("A{n}").as_str()), "row split");
                    rows.push(n.parse::<usize>().unwrap());
                }
            }
        }
        assert_eq!(rows, (0..80).collect::<Vec<_>>());
        assert_eq!(pages[0][0], "Title");
        assert!(!pages[1].contains(&"Title".to_string()));
        let last = pages.last().unwrap();
        assert_eq!(&last[last.len() - 2..], &["Total".to_string(), "Words".to_string()]);
    }

    #[test]
    fn break_starts_a_new_page_and_numbers_count_every_page() {
        let footer = Abs { left: 24.0, width: 500.0, top: Some(806.0), bottom: None, node: tx(st().fixed().dynamic(), "Page {{page}} of {{pages}}") };
        let p = PageSpec { size: (595.28, 841.89), style: st().pad(24.0).size(8.0), kids: vec![tx(st(), "One"), bx(st().brk(true), vec![tx(st(), "Two")])], abs: vec![footer] };
        let pages = page_texts(stack(Family::Inter), &[p]).unwrap();
        assert_eq!(pages.len(), 2);
        assert_eq!(joined(&pages[0]), "One|Page 1 of 2");
        assert_eq!(joined(&pages[1]), "Two|Page 2 of 2");
    }

    #[test]
    fn a_long_paragraph_splits_at_a_line_keeping_two_lines_each_side() {
        let words: Vec<String> = (0..2600).map(|i| format!("w{i}")).collect();
        let pages = page_texts(stack(Family::Inter), &[a4(vec![tx(st(), words.join(" "))])]).unwrap();
        assert!(pages.len() >= 2);
        let text = pages.iter().flatten().cloned().collect::<Vec<_>>().join("");
        assert_eq!(text.split_whitespace().count(), 2600, "every word once");
        assert!(pages.iter().all(|p| p.len() >= 2), "orphans/widows");
    }

    #[test]
    fn empty_paragraphs_are_empty_lines_and_a_last_newline_adds_none() {
        let f = fonts().unwrap();
        let mut cx = Ctx { f, cjk: false, cache: HashMap::new(), page_no: 1, total: None, tight: f32::MAX };
        let ts = TS { fam: stack(Family::Inter), size: 8.0, weight: 400, color: Rgb(0.0, 0.0, 0.0), talign: TA::Left, ls: 0.0, upper: false, lh: None, mono: false };
        assert_eq!(cx.lines(&ts, "a\n\nb", 200.0).len(), 3);
        assert_eq!(cx.lines(&ts, "a\n", 200.0).len(), 1);
        assert_eq!(cx.lines(&ts, "", 200.0).len(), 0);
    }

    #[test]
    fn a_text_of_short_paragraphs_splits_at_a_line_keeping_two_lines_each_side() {
        let words: Vec<String> = (0..1500).map(|i| format!("w{i}")).collect();
        let text = words.chunks(8).map(|c| c.join(" ")).collect::<Vec<_>>().join("\n");
        let pages = page_texts(stack(Family::Inter), &[a4(vec![tx(st(), text)])]).unwrap();
        assert!(pages.len() >= 2);
        let text: String = pages.iter().flatten().cloned().collect::<Vec<_>>().join(" ");
        assert_eq!(text.split_whitespace().count(), 1500, "every word once");
        assert!(pages.iter().all(|p| p.len() >= 2), "orphans/widows");
    }

    #[test]
    fn a_wrap_false_block_taller_than_what_is_left_moves_whole() {
        let mut kids: Vec<N> = (0..60).map(|i| tx(st().pad2(4.0, 0.0), format!("Line {i}"))).collect();
        kids.push(bx(st().nowrap(), (0..12).map(|i| tx(st(), format!("Block {i}"))).collect()));
        let pages = page_texts(stack(Family::Inter), &[a4(kids)]).unwrap();
        let block_pages: Vec<usize> = pages.iter().enumerate().filter(|(_, p)| p.iter().any(|t| t.starts_with("Block"))).map(|(i, _)| i).collect();
        assert_eq!(block_pages.len(), 1, "block split: {pages:?}");
    }
}

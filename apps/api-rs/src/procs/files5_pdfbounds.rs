//! Files round 5 (unswept): the drawn area of a courier label page, so the thermal label sheet
//! can trim each label to its drawing first. A port of packages/core/src/shipping:
//! label-content-bounds.ts (`labelContentBounds`), label-pdf-interpreter.ts
//! (`contentStreamBounds`), label-pdf-lexer.ts (`Lexer`), label-pdf-state.ts (GState, `addRect`,
//! `isWhite`, MAX_TOKENS/MAX_DEPTH), label-pdf-fonts.ts (`readFont`), label-pdf-geometry.ts, and
//! label-sheet-layout.ts's `trimToContent`, on lopdf instead of pdf-lib.
//!
//! Where pdf-lib throws (a `lookupMaybe` type mismatch, a filter it cannot decode, too many
//! drawing steps), TS's `catch` answers the whole visible page: here that is `Err(Fail::Whole)`.
//! Where lopdf and pdf-lib could read the same bytes differently (a predictor or LZW stream, a
//! stream lopdf cannot decode, a box with a non-number), it is `Err(Fail::Back)`: the caller hands
//! the call back to TS rather than trim a label differently.
use lopdf::{Dictionary, Document, Object, ObjectId, Stream};
use std::collections::{HashMap, HashSet};

pub(super) enum Fail {
    /// pdf-lib would have thrown inside `labelContentBounds`: the whole visible page is used.
    Whole,
    /// lopdf and pdf-lib might disagree: hand back to TS.
    Back(String),
}

type Res<T> = Result<T, Fail>;

pub(super) type Matrix = [f64; 6];
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Rect {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
const UNIT: Rect = Rect { x0: 0.0, y0: 0.0, x1: 1.0, y1: 1.0 };
const ZERO: Rect = Rect { x0: 0.0, y0: 0.0, x1: 0.0, y1: 0.0 };
const WHITE: f64 = 0.95;
const MAX_TOKENS: u64 = 2_000_000;
const MAX_DEPTH: u32 = 8;
/// Decoded bytes per stream at most: a decompression bomb hands back instead of filling memory
/// (TS has no cap; a real label stream is a few hundred KB).
const MAX_DECODED: usize = 64 * 1024 * 1024;

fn mul(m: &Matrix, n: &Matrix) -> Matrix {
    [
        m[0] * n[0] + m[1] * n[2],
        m[0] * n[1] + m[1] * n[3],
        m[2] * n[0] + m[3] * n[2],
        m[2] * n[1] + m[3] * n[3],
        m[4] * n[0] + m[5] * n[2] + n[4],
        m[4] * n[1] + m[5] * n[3] + n[5],
    ]
}
fn apply(m: &Matrix, x: f64, y: f64) -> (f64, f64) {
    (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
}
fn transform_rect(r: &Rect, m: &Matrix) -> Rect {
    let pts = [apply(m, r.x0, r.y0), apply(m, r.x1, r.y0), apply(m, r.x0, r.y1), apply(m, r.x1, r.y1)];
    // Math.min(...) / Math.max(...): NaN anywhere gives NaN.
    let fold = |f: fn(f64, f64) -> f64, k: usize| pts.iter().map(|p| if k == 0 { p.0 } else { p.1 }).fold(None, |a: Option<f64>, v| Some(match a { None => v, Some(a) => f(a, v) })).unwrap_or(f64::NAN);
    Rect { x0: fold(js_min, 0), y0: fold(js_min, 1), x1: fold(js_max, 0), y1: fold(js_max, 1) }
}
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}
fn intersect(a: &Rect, b: Option<&Rect>) -> Option<Rect> {
    let Some(b) = b else { return Some(*a) };
    let r = Rect { x0: js_max(a.x0, b.x0), y0: js_max(a.y0, b.y0), x1: js_min(a.x1, b.x1), y1: js_min(a.y1, b.y1) };
    (r.x1 > r.x0 && r.y1 > r.y0).then_some(r)
}

fn is_white(vals: &[f64]) -> bool {
    match vals.len() {
        1 => vals[0] >= WHITE,
        3 => vals.iter().all(|v| *v >= WHITE),
        4 => vals.iter().all(|v| *v <= 1.0 - WHITE),
        _ => false,
    }
}

// ---- pdf-lib lookups ------------------------------------------------------------------------------

/// `context.lookup(..)`: one level of reference resolved; a dangling reference is undefined.
fn deref<'a>(doc: &'a Document, o: &'a Object) -> Option<&'a Object> {
    match o {
        Object::Reference(id) => doc.get_object(*id).ok(),
        o => Some(o),
    }
}
/// `dict.lookupMaybe(key, ..)` before the type check: undefined for missing or null.
fn look<'a>(doc: &'a Document, d: &'a Dictionary, key: &[u8]) -> Option<&'a Object> {
    d.get(key).ok().and_then(|o| deref(doc, o)).filter(|o| !matches!(o, Object::Null))
}
fn look_dict<'a>(doc: &'a Document, d: &'a Dictionary, key: &[u8]) -> Res<Option<&'a Dictionary>> {
    match look(doc, d, key) {
        None => Ok(None),
        Some(Object::Dictionary(x)) => Ok(Some(x)),
        Some(_) => Err(Fail::Whole),
    }
}
fn look_arr<'a>(doc: &'a Document, d: &'a Dictionary, key: &[u8]) -> Res<Option<&'a Vec<Object>>> {
    match look(doc, d, key) {
        None => Ok(None),
        Some(Object::Array(x)) => Ok(Some(x)),
        Some(_) => Err(Fail::Whole),
    }
}
fn look_name<'a>(doc: &'a Document, d: &'a Dictionary, key: &[u8]) -> Res<Option<&'a [u8]>> {
    match look(doc, d, key) {
        None => Ok(None),
        Some(Object::Name(x)) => Ok(Some(x.as_slice())),
        Some(_) => Err(Fail::Whole),
    }
}
fn num_of(o: &Object) -> Option<f64> {
    match o {
        Object::Integer(i) => Some(*i as f64),
        Object::Real(r) => Some(f64::from(*r)),
        _ => None,
    }
}
fn look_num(doc: &Document, d: Option<&Dictionary>, key: &[u8]) -> Res<Option<f64>> {
    let Some(d) = d else { return Ok(None) };
    match look(doc, d, key) {
        None => Ok(None),
        Some(o) => num_of(o).map(Some).ok_or(Fail::Whole),
    }
}
/// `array.lookup(i)`: resolved, undefined past the end.
fn at<'a>(doc: &'a Document, a: &'a [Object], i: usize) -> Option<&'a Object> {
    a.get(i).and_then(|o| deref(doc, o))
}
/// `numbers(arr)`: unresolved entries that are not numbers count 0.
fn numbers(a: Option<&Vec<Object>>) -> Vec<f64> {
    a.map(|a| a.iter().map(|v| num_of(v).unwrap_or(0.0)).collect()).unwrap_or_default()
}
/// A page attribute that may sit on a parent `Pages` node (`getInheritableAttribute`).
pub(super) fn inherited<'a>(doc: &'a Document, page: &'a Dictionary, key: &[u8]) -> Option<&'a Object> {
    let mut cur = Some(page);
    let mut guard = 0;
    while let Some(d) = cur {
        if let Ok(v) = d.get(key) {
            return deref(doc, v);
        }
        guard += 1;
        if guard > 64 {
            return None;
        }
        cur = d.get(b"Parent").ok().and_then(|p| deref(doc, p)).and_then(|o| o.as_dict().ok());
    }
    None
}

/// `decodePDFRawStream(..).decode()`: the filters pdf-lib knows; any other throws in TS (Whole).
fn decode(s: &Stream) -> Res<Vec<u8>> {
    let filters: Vec<Vec<u8>> = match s.dict.get(b"Filter") {
        Err(_) => vec![],
        Ok(Object::Name(n)) => vec![n.clone()],
        Ok(Object::Array(a)) => a.iter().map(|f| f.as_name().map(<[u8]>::to_vec).unwrap_or_default()).collect(),
        Ok(Object::Null) => vec![],
        Ok(_) => return Err(Fail::Back("a stream /Filter that is not a name".into())),
    };
    for f in &filters {
        match f.as_slice() {
            b"FlateDecode" | b"Fl" | b"ASCIIHexDecode" | b"AHx" | b"ASCII85Decode" | b"A85" | b"RunLengthDecode" | b"RL" => {}
            b"LZWDecode" | b"LZW" => return Err(Fail::Back("an LZW stream (EarlyChange handling may differ)".into())),
            _ => return Err(Fail::Whole),
        }
    }
    if !filters.is_empty() && s.dict.get(b"DecodeParms").is_ok_and(|p| !matches!(p, Object::Null)) {
        return Err(Fail::Back("a stream with /DecodeParms (lopdf applies predictors, pdf-lib does not)".into()));
    }
    if filters.is_empty() {
        return Ok(s.content.clone());
    }
    s.decompressed_content_with_limit(MAX_DECODED).map_err(|e| Fail::Back(format!("stream decode: {e}")))
}

/// Whether pdf-lib can decode every content stream of a page (`embedPage` decodes them; a filter
/// it does not know throws, and `mergeLabelSheet` marks the file unreadable). Back when unsure.
pub(super) fn page_streams_decodable(doc: &Document, page: &Dictionary) -> Result<bool, String> {
    let Some(contents) = look(doc, page, b"Contents") else { return Ok(true) };
    let mut list: Vec<&Object> = vec![];
    match contents {
        Object::Array(a) => list.extend(a.iter().filter_map(|o| deref(doc, o))),
        o => list.push(o),
    }
    for o in list {
        if let Object::Stream(s) = o {
            match decode(s) {
                Ok(_) => {}
                Err(Fail::Whole) => return Ok(false),
                Err(Fail::Back(w)) => return Err(w),
            }
        }
    }
    Ok(true)
}

// ---- fonts ------------------------------------------------------------------------------------------

#[derive(Clone)]
enum Widths {
    Fixed(f64),
    Simple { first: f64, widths: Vec<f64>, missing: Option<f64> },
    /// Two-byte codes 0..=65535 (a 2-byte string can only make those).
    Cid(std::rc::Rc<Vec<f64>>),
}
#[derive(Clone)]
struct Font {
    two_byte: bool,
    w: Widths,
}
impl Font {
    fn width(&self, code: u32) -> f64 {
        match &self.w {
            Widths::Fixed(w) => *w,
            Widths::Simple { first, widths, missing } => {
                let idx = code as f64 - first;
                if idx >= 0.0 && idx.fract() == 0.0 && (idx as usize) < widths.len() {
                    widths[idx as usize]
                } else {
                    missing.unwrap_or(600.0)
                }
            }
            Widths::Cid(t) => t[code as usize & 0xffff],
        }
    }
}
const FALLBACK: Font = Font { two_byte: false, w: Widths::Fixed(600.0) };

/// `readFont`.
fn read_font(doc: &Document, dict: Option<&Dictionary>) -> Res<Font> {
    let Some(dict) = dict else { return Ok(FALLBACK) };
    let subtype = look_name(doc, dict, b"Subtype")?;
    if subtype == Some(b"Type0".as_slice()) {
        let desc = look_arr(doc, dict, b"DescendantFonts")?.and_then(|a| at(doc, a, 0));
        let cid = match desc {
            Some(Object::Dictionary(d)) => Some(d),
            _ => None,
        };
        let dw = look_num(doc, cid, b"DW")?.unwrap_or(1000.0);
        let mut table = vec![dw; 65536];
        let w = match cid {
            Some(c) => look_arr(doc, c, b"W")?,
            None => None,
        };
        if let Some(w) = w {
            let mut i = 0;
            while i < w.len() {
                let Some(first) = at(doc, w, i).and_then(num_of) else { break };
                let second = at(doc, w, i + 1);
                if let Some(Object::Array(list)) = second {
                    for k in 0..list.len() {
                        if let Some(v) = at(doc, list, k).and_then(num_of) {
                            set_width(&mut table, first + k as f64, v);
                        }
                    }
                    i += 2;
                } else {
                    let third = at(doc, w, i + 2).and_then(num_of);
                    if let (Some(second), Some(third)) = (second.and_then(num_of), third) {
                        let last = second.min(first + 65535.0);
                        // `for (c = first; c <= last; c++)`: only whole codes inside 0..=65535 can be read.
                        if first.fract() == 0.0 {
                            let lo = first.max(0.0);
                            let hi = last.min(65535.0);
                            let mut c = lo;
                            while c <= hi {
                                table[c as usize] = third;
                                c += 1.0;
                            }
                        }
                    }
                    i += 3;
                }
            }
        }
        return Ok(Font { two_byte: true, w: Widths::Cid(std::rc::Rc::new(table)) });
    }
    let first = look_num(doc, Some(dict), b"FirstChar")?.unwrap_or(0.0);
    let arr = look_arr(doc, dict, b"Widths")?;
    let descriptor = look_dict(doc, dict, b"FontDescriptor")?;
    let missing = look_num(doc, descriptor, b"MissingWidth")?;
    let fm = look_arr(doc, dict, b"FontMatrix")?.and_then(|a| at(doc, a, 0)).and_then(num_of);
    let unit = match (subtype == Some(b"Type3".as_slice()), fm) {
        (true, Some(f)) => f * 1000.0,
        _ => 1.0,
    };
    let Some(arr) = arr else { return Ok(Font { two_byte: false, w: Widths::Fixed(missing.unwrap_or(600.0)) }) };
    let widths = (0..arr.len()).map(|i| at(doc, arr, i).and_then(num_of).map(|v| v * unit).unwrap_or(600.0)).collect();
    Ok(Font { two_byte: false, w: Widths::Simple { first, widths, missing } })
}
fn set_width(table: &mut [f64], code: f64, v: f64) {
    if code >= 0.0 && code <= 65535.0 && code.fract() == 0.0 {
        table[code as usize] = v;
    }
}

// ---- lexer ------------------------------------------------------------------------------------------

#[derive(Clone, Debug)]
enum Opd {
    Num(f64),
    Name(Vec<u8>),
    Str(Vec<u8>),
    Arr(Vec<Opd>),
    Null,
}
enum Tok {
    Opd(Opd),
    Op(Vec<u8>),
    Open,
    Close,
    DictOpen,
    DictClose,
    End,
}
fn is_space(c: u8) -> bool {
    matches!(c, 0 | 9 | 10 | 12 | 13 | 32)
}
fn is_delim(c: u8) -> bool {
    matches!(c, 40 | 41 | 60 | 62 | 91 | 93 | 123 | 125 | 47 | 37)
}
fn hex_val(c: u8) -> i32 {
    match c {
        b'0'..=b'9' => (c - 48) as i32,
        b'A'..=b'F' => (c - 55) as i32,
        b'a'..=b'f' => (c - 87) as i32,
        _ => -1,
    }
}
/// `/^[+-]?(\d+\.?\d*|\.\d+)$/`.
fn number_word(w: &[u8]) -> Option<f64> {
    let body = match w.first() {
        Some(b'+') | Some(b'-') => &w[1..],
        _ => w,
    };
    let ok = if let Some(rest) = body.strip_prefix(b".") {
        !rest.is_empty() && rest.iter().all(u8::is_ascii_digit)
    } else {
        let int = body.iter().take_while(|c| c.is_ascii_digit()).count();
        int > 0 && match &body[int..] {
            [] => true,
            [b'.', frac @ ..] => frac.iter().all(u8::is_ascii_digit),
            _ => false,
        }
    };
    if !ok {
        return None;
    }
    let s = std::str::from_utf8(w).ok()?;
    // `Number("5.")` is 5 and `Number(".5")` 0.5; Rust parses both shapes too.
    s.parse::<f64>().ok().filter(|n| n.is_finite())
}

struct Lexer<'a> {
    b: &'a [u8],
    pos: usize,
}
impl<'a> Lexer<'a> {
    fn byte(&self, i: usize) -> Option<u8> {
        self.b.get(i).copied()
    }
    fn next(&mut self) -> Tok {
        loop {
            loop {
                while self.pos < self.b.len() && is_space(self.b[self.pos]) {
                    self.pos += 1;
                }
                if self.pos >= self.b.len() {
                    return Tok::End;
                }
                if self.b[self.pos] != 37 {
                    break;
                }
                while self.pos < self.b.len() && self.b[self.pos] != 10 && self.b[self.pos] != 13 {
                    self.pos += 1;
                }
            }
            let c = self.b[self.pos];
            match c {
                40 => return Tok::Opd(Opd::Str(self.literal())),
                60 => {
                    if self.byte(self.pos + 1) == Some(60) {
                        self.pos += 2;
                        return Tok::DictOpen;
                    }
                    return Tok::Opd(Opd::Str(self.hex()));
                }
                62 => {
                    self.pos += if self.byte(self.pos + 1) == Some(62) { 2 } else { 1 };
                    return Tok::DictClose;
                }
                91 => {
                    self.pos += 1;
                    return Tok::Open;
                }
                93 => {
                    self.pos += 1;
                    return Tok::Close;
                }
                123 | 125 => {
                    self.pos += 1;
                    continue;
                }
                47 => {
                    self.pos += 1;
                    return Tok::Opd(Opd::Name(self.word().to_vec()));
                }
                _ => {}
            }
            let word = self.word().to_vec();
            if word.is_empty() {
                self.pos += 1;
                continue;
            }
            if let Some(n) = number_word(&word) {
                return Tok::Opd(Opd::Num(n));
            }
            if word == b"true" || word == b"false" || word == b"null" {
                return Tok::Opd(Opd::Null);
            }
            return Tok::Op(word);
        }
    }
    fn word(&mut self) -> &'a [u8] {
        let start = self.pos;
        while self.pos < self.b.len() && !is_space(self.b[self.pos]) && !is_delim(self.b[self.pos]) {
            self.pos += 1;
        }
        &self.b[start..self.pos]
    }
    fn literal(&mut self) -> Vec<u8> {
        let mut out = Vec::new();
        let mut depth = 1;
        self.pos += 1;
        while self.pos < self.b.len() {
            let c = self.b[self.pos];
            self.pos += 1;
            if c == 92 {
                // `b[pos++]` past the end is undefined in TS: pushed, it becomes 0 in the Uint8Array.
                let e = self.byte(self.pos);
                self.pos += 1;
                match e {
                    Some(e @ 48..=55) => {
                        let mut v = (e - 48) as u32;
                        let mut k = 0;
                        while k < 2 && matches!(self.byte(self.pos), Some(48..=55)) {
                            v = v * 8 + (self.b[self.pos] - 48) as u32;
                            self.pos += 1;
                            k += 1;
                        }
                        out.push((v & 0xff) as u8);
                    }
                    Some(13) => {
                        if self.byte(self.pos) == Some(10) {
                            self.pos += 1;
                        }
                    }
                    Some(10) => {}
                    Some(e) => out.push(match e {
                        110 => 10,
                        114 => 13,
                        116 => 9,
                        98 => 8,
                        102 => 12,
                        e => e,
                    }),
                    None => out.push(0),
                }
                continue;
            }
            if c == 40 {
                depth += 1;
            }
            if c == 41 {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
            out.push(c);
        }
        out
    }
    fn hex(&mut self) -> Vec<u8> {
        let mut out = Vec::new();
        let mut hi = -1;
        self.pos += 1;
        while self.pos < self.b.len() {
            let c = self.b[self.pos];
            self.pos += 1;
            if c == 62 {
                break;
            }
            let v = hex_val(c);
            if v < 0 {
                continue;
            }
            if hi < 0 {
                hi = v;
            } else {
                out.push((hi * 16 + v) as u8);
                hi = -1;
            }
        }
        if hi >= 0 {
            out.push((hi * 16) as u8);
        }
        out
    }
    fn skip_inline_image(&mut self) {
        let b = self.b;
        self.pos += 1;
        while self.pos + 1 < b.len() {
            if b[self.pos] == 69 && b[self.pos + 1] == 73 && self.pos >= 1 && is_space(b[self.pos - 1]) && (self.pos + 2 >= b.len() || is_space(b[self.pos + 2])) {
                self.pos += 2;
                return;
            }
            self.pos += 1;
        }
        self.pos = b.len();
    }
}

// ---- interpreter ------------------------------------------------------------------------------------

#[derive(Clone)]
struct GState {
    ctm: Matrix,
    clip: Option<Rect>,
    fill_white: bool,
    stroke_white: bool,
    line_width: f64,
    font: Font,
    font_size: f64,
    char_space: f64,
    word_space: f64,
    h_scale: f64,
    leading: f64,
    rise: f64,
    render: f64,
}

struct Run {
    visible: Rect,
    bounds: Option<Rect>,
    tokens: u64,
    seen: HashSet<ObjectId>,
}
impl Run {
    fn add_rect(&mut self, r: &Rect, clip: Option<&Rect>) {
        let Some(vis) = intersect(r, clip) else { return };
        let Some(in_page) = intersect(&vis, Some(&self.visible)) else { return };
        self.bounds = Some(match self.bounds {
            Some(b) => Rect { x0: js_min(b.x0, in_page.x0), y0: js_min(b.y0, in_page.y0), x1: js_max(b.x1, in_page.x1), y1: js_max(b.y1, in_page.y1) },
            None => in_page,
        });
    }
}

fn nums(ops: &[Opd]) -> Vec<f64> {
    ops.iter().filter_map(|o| if let Opd::Num(n) = o { Some(*n) } else { None }).collect()
}
fn name_of(o: Option<&Opd>) -> Option<&[u8]> {
    match o {
        Some(Opd::Name(n)) => Some(n.as_slice()),
        _ => None,
    }
}
fn n_at(n: &[f64], i: usize, d: f64) -> f64 {
    n.get(i).copied().unwrap_or(d)
}

fn run(ctx: &mut Run, doc: &Document, bytes: &[u8], resources: Option<&Dictionary>, start: GState, depth: u32) -> Res<()> {
    let mut lex = Lexer { b: bytes, pos: 0 };
    let mut stack: Vec<GState> = Vec::new();
    let mut gs = start;
    let mut fonts: HashMap<Vec<u8>, Font> = HashMap::new();
    let mut ops: Vec<Opd> = Vec::new();
    let mut arrays: Vec<Vec<Opd>> = Vec::new();
    let mut dict_depth = 0u32;
    let mut path: Option<Rect> = None;
    let mut pending_clip = false;
    let mut tm: Matrix = IDENTITY;
    let mut tlm: Matrix = IDENTITY;

    let point = |path: &mut Option<Rect>, gs: &GState, x: f64, y: f64| {
        let (px, py) = apply(&gs.ctm, x, y);
        *path = Some(match *path {
            Some(p) => Rect { x0: js_min(p.x0, px), y0: js_min(p.y0, py), x1: js_max(p.x1, px), y1: js_max(p.y1, py) },
            None => Rect { x0: px, y0: py, x1: px, y1: py },
        });
    };
    let scale = |gs: &GState| (gs.ctm[0] * gs.ctm[3] - gs.ctm[1] * gs.ctm[2]).abs().sqrt();

    loop {
        ctx.tokens += 1;
        if ctx.tokens > MAX_TOKENS {
            // TooComplex: thrown, caught by labelContentBounds (the whole page).
            return Err(Fail::Whole);
        }
        let tok = lex.next();
        let op = match tok {
            Tok::End => break,
            Tok::DictOpen => {
                dict_depth += 1;
                continue;
            }
            Tok::DictClose => {
                if dict_depth > 0 {
                    dict_depth -= 1;
                    if dict_depth == 0 {
                        ops.push(Opd::Null);
                    }
                }
                continue;
            }
            _ if dict_depth > 0 => continue,
            Tok::Open => {
                arrays.push(Vec::new());
                continue;
            }
            Tok::Close => {
                if let Some(arr) = arrays.pop() {
                    match arrays.last_mut() {
                        Some(a) => a.push(Opd::Arr(arr)),
                        None => ops.push(Opd::Arr(arr)),
                    }
                }
                continue;
            }
            Tok::Opd(v) => {
                match arrays.last_mut() {
                    Some(a) => a.push(v),
                    None => ops.push(v),
                }
                continue;
            }
            Tok::Op(op) => op,
        };
        let n = nums(&ops);
        match op.as_slice() {
            b"q" => stack.push(gs.clone()),
            b"Q" => {
                if let Some(g) = stack.pop() {
                    gs = g;
                }
            }
            b"cm" => {
                if n.len() == 6 {
                    gs.ctm = mul(&[n[0], n[1], n[2], n[3], n[4], n[5]], &gs.ctm);
                }
            }
            b"w" => gs.line_width = n_at(&n, 0, gs.line_width),
            b"m" | b"l" => point(&mut path, &gs, n_at(&n, 0, 0.0), n_at(&n, 1, 0.0)),
            b"c" => {
                point(&mut path, &gs, n_at(&n, 0, 0.0), n_at(&n, 1, 0.0));
                point(&mut path, &gs, n_at(&n, 2, 0.0), n_at(&n, 3, 0.0));
                point(&mut path, &gs, n_at(&n, 4, 0.0), n_at(&n, 5, 0.0));
            }
            b"v" | b"y" => {
                point(&mut path, &gs, n_at(&n, 0, 0.0), n_at(&n, 1, 0.0));
                point(&mut path, &gs, n_at(&n, 2, 0.0), n_at(&n, 3, 0.0));
            }
            b"re" => {
                let (x, y, w, h) = (n_at(&n, 0, 0.0), n_at(&n, 1, 0.0), n_at(&n, 2, 0.0), n_at(&n, 3, 0.0));
                point(&mut path, &gs, x, y);
                point(&mut path, &gs, x + w, y);
                point(&mut path, &gs, x, y + h);
                point(&mut path, &gs, x + w, y + h);
            }
            b"W" | b"W*" => pending_clip = true,
            b"S" | b"s" | b"f" | b"F" | b"f*" | b"B" | b"B*" | b"b" | b"b*" | b"n" => {
                let (fill, stroke) = match op.as_slice() {
                    b"S" | b"s" => (false, true),
                    b"f" | b"F" | b"f*" => (true, false),
                    b"n" => (false, false),
                    _ => (true, true),
                };
                if let Some(p) = path {
                    if pending_clip {
                        gs.clip = Some(intersect(&p, gs.clip.as_ref()).unwrap_or(ZERO));
                    }
                    let ink_fill = fill && !gs.fill_white;
                    let ink_stroke = stroke && !gs.stroke_white;
                    if ink_fill || ink_stroke {
                        let grow = if ink_stroke { (gs.line_width.max(1.0) * scale(&gs)) / 2.0 } else { 0.0 };
                        let clip = gs.clip;
                        ctx.add_rect(&Rect { x0: p.x0 - grow, y0: p.y0 - grow, x1: p.x1 + grow, y1: p.y1 + grow }, clip.as_ref());
                    }
                }
                path = None;
                pending_clip = false;
            }
            b"g" | b"rg" | b"k" => gs.fill_white = is_white(&n),
            b"G" | b"RG" | b"K" => gs.stroke_white = is_white(&n),
            b"sc" | b"scn" => gs.fill_white = n.len() == ops.len() && is_white(&n),
            b"SC" | b"SCN" => gs.stroke_white = n.len() == ops.len() && is_white(&n),
            b"cs" => gs.fill_white = false,
            b"CS" => gs.stroke_white = false,
            b"BT" => {
                tm = IDENTITY;
                tlm = IDENTITY;
            }
            b"Tf" => {
                if let Some(name) = name_of(ops.first()) {
                    let font = match fonts.get(name) {
                        Some(f) => f.clone(),
                        None => {
                            let dict = match resources {
                                Some(r) => match look_dict(doc, r, b"Font")? {
                                    Some(fd) => look_dict(doc, fd, name)?,
                                    None => None,
                                },
                                None => None,
                            };
                            let f = read_font(doc, dict)?;
                            fonts.insert(name.to_vec(), f.clone());
                            f
                        }
                    };
                    gs.font = font;
                }
                gs.font_size = n_at(&n, 0, gs.font_size);
            }
            b"Tc" => gs.char_space = n_at(&n, 0, 0.0),
            b"Tw" => gs.word_space = n_at(&n, 0, 0.0),
            b"Tz" => gs.h_scale = n_at(&n, 0, 100.0) / 100.0,
            b"TL" => gs.leading = n_at(&n, 0, 0.0),
            b"Ts" => gs.rise = n_at(&n, 0, 0.0),
            b"Tr" => gs.render = n_at(&n, 0, 0.0),
            b"Td" => {
                tlm = mul(&[1.0, 0.0, 0.0, 1.0, n_at(&n, 0, 0.0), n_at(&n, 1, 0.0)], &tlm);
                tm = tlm;
            }
            b"TD" => {
                gs.leading = -n_at(&n, 1, 0.0);
                tlm = mul(&[1.0, 0.0, 0.0, 1.0, n_at(&n, 0, 0.0), n_at(&n, 1, 0.0)], &tlm);
                tm = tlm;
            }
            b"Tm" => {
                if n.len() == 6 {
                    tlm = [n[0], n[1], n[2], n[3], n[4], n[5]];
                    tm = tlm;
                }
            }
            b"T*" => {
                tlm = mul(&[1.0, 0.0, 0.0, 1.0, 0.0, -gs.leading], &tlm);
                tm = tlm;
            }
            b"Tj" | b"'" | b"\"" => {
                if op.as_slice() == b"\"" {
                    gs.word_space = n_at(&n, 0, gs.word_space);
                    gs.char_space = n_at(&n, 1, gs.char_space);
                }
                if op.as_slice() != b"Tj" {
                    tlm = mul(&[1.0, 0.0, 0.0, 1.0, 0.0, -gs.leading], &tlm);
                    tm = tlm;
                }
                if let Some(Opd::Str(s)) = ops.last() {
                    show(ctx, &gs, &mut tm, s);
                }
            }
            b"TJ" => {
                if let Some(Opd::Arr(arr)) = ops.first() {
                    for item in arr {
                        match item {
                            Opd::Num(v) => tm = mul(&[1.0, 0.0, 0.0, 1.0, (-v / 1000.0) * gs.font_size * gs.h_scale, 0.0], &tm),
                            Opd::Str(s) => show(ctx, &gs, &mut tm, s),
                            _ => {}
                        }
                    }
                }
            }
            b"Do" => {
                if let Some(name) = name_of(ops.first()) {
                    do_xobject(ctx, doc, resources, &gs, name, depth)?;
                }
            }
            b"BI" => {
                loop {
                    match lex.next() {
                        Tok::End => break,
                        Tok::Op(w) if w == b"ID" => {
                            lex.skip_inline_image();
                            break;
                        }
                        _ => {}
                    }
                }
                let r = transform_rect(&UNIT, &gs.ctm);
                ctx.add_rect(&r, gs.clip.as_ref());
            }
            b"sh" => {
                let v = ctx.visible;
                ctx.add_rect(&v, gs.clip.as_ref());
            }
            _ => {}
        }
        ops.clear();
        arrays.clear();
    }
    Ok(())
}

fn show(ctx: &mut Run, gs: &GState, tm: &mut Matrix, s: &[u8]) {
    let f = &gs.font;
    let mut w = 0.0;
    let step = if f.two_byte { 2 } else { 1 };
    let mut i = 0;
    while i + step <= s.len() {
        let code = if f.two_byte { s[i] as u32 * 256 + s[i + 1] as u32 } else { s[i] as u32 };
        w += (f.width(code) / 1000.0) * gs.font_size + gs.char_space;
        if !f.two_byte && code == 32 {
            w += gs.word_space;
        }
        i += step;
    }
    w *= gs.h_scale;
    let r = gs.render;
    let hidden = r == 3.0
        || r == 7.0
        || (gs.fill_white && gs.stroke_white)
        || (gs.fill_white && (r == 0.0 || r == 4.0))
        || (gs.stroke_white && (r == 1.0 || r == 5.0));
    if !hidden && w != 0.0 {
        let b = Rect { x0: js_min(0.0, w), x1: js_max(0.0, w), y0: gs.rise - 0.25 * gs.font_size, y1: gs.rise + 0.9 * gs.font_size };
        let r = transform_rect(&b, &mul(tm, &gs.ctm));
        ctx.add_rect(&r, gs.clip.as_ref());
    }
    *tm = mul(&[1.0, 0.0, 0.0, 1.0, w, 0.0], tm);
}

fn do_xobject(ctx: &mut Run, doc: &Document, resources: Option<&Dictionary>, gs: &GState, name: &[u8], depth: u32) -> Res<()> {
    let Some(res) = resources else { return Ok(()) };
    let Some(xd) = look_dict(doc, res, b"XObject")? else { return Ok(()) };
    // `PDFDict.lookup(name)`: one reference resolved; only an indirect stream can be one.
    let (id, xobj) = match xd.get(name) {
        Ok(Object::Reference(id)) => match doc.get_object(*id) {
            Ok(Object::Stream(s)) => (*id, s),
            _ => return Ok(()),
        },
        _ => return Ok(()),
    };
    let subtype = look_name(doc, &xobj.dict, b"Subtype")?;
    if subtype == Some(b"Image".as_slice()) {
        let r = transform_rect(&UNIT, &gs.ctm);
        ctx.add_rect(&r, gs.clip.as_ref());
        return Ok(());
    }
    if subtype != Some(b"Form".as_slice()) {
        return Ok(());
    }
    if depth >= MAX_DEPTH || ctx.seen.contains(&id) {
        let v = ctx.visible;
        ctx.add_rect(&v, gs.clip.as_ref());
        return Ok(());
    }
    let m = numbers(look_arr(doc, &xobj.dict, b"Matrix")?);
    let m: Matrix = if m.len() == 6 { [m[0], m[1], m[2], m[3], m[4], m[5]] } else { IDENTITY };
    let ctm = mul(&m, &gs.ctm);
    let bb = numbers(look_arr(doc, &xobj.dict, b"BBox")?);
    let mut clip = gs.clip;
    if bb.len() == 4 {
        let (a, b, c, d) = (bb[0], bb[1], bb[2], bb[3]);
        let bx = Rect { x0: js_min(a, c), y0: js_min(b, d), x1: js_max(a, c), y1: js_max(b, d) };
        clip = Some(intersect(&transform_rect(&bx, &ctm), clip.as_ref()).unwrap_or(ZERO));
    }
    let content = decode(xobj)?;
    ctx.seen.insert(id);
    let own = look_dict(doc, &xobj.dict, b"Resources")?;
    let mut next = gs.clone();
    next.ctm = ctm;
    next.clip = clip;
    run(ctx, doc, &content, own.or(resources), next, depth + 1)?;
    ctx.seen.remove(&id);
    Ok(())
}

/// A page box as pdf-lib's `asRectangle()` reads it (not normalised): (x, y, width, height).
pub(super) fn page_box(doc: &Document, page: &Dictionary, key: &[u8]) -> Result<Option<(f64, f64, f64, f64)>, String> {
    let Some(o) = inherited(doc, page, key) else { return Ok(None) };
    let Object::Array(a) = o else { return Err(format!("/{} is not an array", String::from_utf8_lossy(key))) };
    let v: Vec<f64> = a.iter().map(|x| num_of(x).ok_or_else(|| format!("/{} entry not a number", String::from_utf8_lossy(key)))).collect::<Result<_, _>>()?;
    if v.len() < 4 {
        return Err(format!("/{} with fewer than 4 numbers", String::from_utf8_lossy(key)));
    }
    Ok(Some((v[0], v[1], v[2] - v[0], v[3] - v[1])))
}

/// `labelContentBounds(page)` over the page's crop box `visible` (x, y, w, h): Ok(None) when
/// nothing is drawn, Ok(Some(box)) the drawn box, Err(reason) to hand back.
pub(super) fn label_content_bounds(doc: &Document, page: &Dictionary, visible: (f64, f64, f64, f64)) -> Result<Option<(f64, f64, f64, f64)>, String> {
    let vis = Rect { x0: visible.0, y0: visible.1, x1: visible.0 + visible.2, y1: visible.1 + visible.3 };
    let whole = Some(visible);
    let go = || -> Res<Option<Rect>> {
        let mut joined: Vec<u8> = Vec::new();
        let contents = page.get(b"Contents").ok().and_then(|o| deref(doc, o));
        let mut parts: Vec<&Object> = vec![];
        match contents {
            Some(Object::Array(a)) => parts.extend(a.iter().filter_map(|o| deref(doc, o))),
            Some(o) => parts.push(o),
            None => {}
        }
        for p in parts {
            if let Object::Stream(s) = p {
                joined.extend_from_slice(&decode(s)?);
                joined.push(10);
            }
        }
        // `page.node.Resources()`: inherited, a dictionary or nothing (another type throws).
        let resources = match inherited(doc, page, b"Resources") {
            None | Some(Object::Null) => None,
            Some(Object::Dictionary(d)) => Some(d),
            Some(_) => return Err(Fail::Whole),
        };
        let mut ctx = Run { visible: vis, bounds: None, tokens: 0, seen: HashSet::new() };
        let start = GState {
            ctm: IDENTITY,
            clip: None,
            fill_white: false,
            stroke_white: false,
            line_width: 1.0,
            font: FALLBACK,
            font_size: 0.0,
            char_space: 0.0,
            word_space: 0.0,
            h_scale: 1.0,
            leading: 0.0,
            rise: 0.0,
            render: 0.0,
        };
        run(&mut ctx, doc, &joined, resources, start, 0)?;
        Ok(ctx.bounds)
    };
    match go() {
        Ok(None) => Ok(None),
        Ok(Some(r)) => Ok(Some((r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0))),
        Err(Fail::Whole) => Ok(whole),
        Err(Fail::Back(w)) => Err(w),
    }
}

const PT_PER_MM: f64 = 72.0 / 25.4;
/// `LABEL_TRIM_PAD` and `TRIM_MIN`.
const TRIM_PAD: f64 = 1.0 * PT_PER_MM;
const TRIM_MIN: f64 = 20.0 * PT_PER_MM;

/// `trimToContent(page, content)`: boxes are (x, y, width, height).
pub(super) fn trim_to_content(page: (f64, f64, f64, f64), content: Option<(f64, f64, f64, f64)>) -> (f64, f64, f64, f64) {
    let Some(c) = content else { return page };
    if c.2 < TRIM_MIN && c.3 < TRIM_MIN {
        return page;
    }
    let x0 = js_max(page.0, c.0 - TRIM_PAD);
    let y0 = js_max(page.1, c.1 - TRIM_PAD);
    let x1 = js_min(page.0 + page.2, c.0 + c.2 + TRIM_PAD);
    let y1 = js_min(page.1 + page.3, c.1 + c.3 + TRIM_PAD);
    // `if (x1 <= x0 || y1 <= y0) return page`: NaN compares false, so it falls through as in JS.
    if x1 <= x0 || y1 <= y0 {
        return page;
    }
    (x0, y0, x1 - x0, y1 - y0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_like_js() {
        assert_eq!(number_word(b"5."), Some(5.0));
        assert_eq!(number_word(b".5"), Some(0.5));
        assert_eq!(number_word(b"-.5"), Some(-0.5));
        assert_eq!(number_word(b"1e5"), None);
        assert_eq!(number_word(b"."), None);
        assert_eq!(number_word(b"+"), None);
    }

    #[test]
    fn bounds_of_a_box_and_text() {
        let doc = Document::with_version("1.7");
        let page = Dictionary::new();
        let mut run_ = Run { visible: Rect { x0: 0.0, y0: 0.0, x1: 600.0, y1: 800.0 }, bounds: None, tokens: 0, seen: HashSet::new() };
        let start = GState { ctm: IDENTITY, clip: None, fill_white: false, stroke_white: false, line_width: 1.0, font: FALLBACK, font_size: 0.0, char_space: 0.0, word_space: 0.0, h_scale: 1.0, leading: 0.0, rise: 0.0, render: 0.0 };
        let _ = page;
        run(&mut run_, &doc, b"1 1 1 rg 0 0 600 800 re f 0 g 10 20 30 40 re f BT /F1 10 Tf 100 100 Td (ab) Tj ET", None, start, 0).ok();
        let b = run_.bounds.expect("bounds");
        assert_eq!((b.x0, b.y0), (10.0, 20.0));
        assert!((b.x1 - 112.0).abs() < 1e-9, "{}", b.x1);
        assert!((b.y1 - 109.0).abs() < 1e-9, "{}", b.y1);
    }
}

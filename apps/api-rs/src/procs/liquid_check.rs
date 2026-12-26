//! Edit code's file checks (core `theme-code/check.ts`) and the Liquid parse a save runs
//! (`codeProblems` in `theme-code/files.ts`), for the theme code writes in `kit_writes_liquid.rs`.
//!
//! - `check_json`, `check_css`, `check_liquid`, `check_code`: exact ports. They work on UTF-16
//!   units like the TS (`text[i]`, `indexOf`), so lines, columns and messages match.
//! - `liquid_parses`: TS parses a `.liquid` file with LiquidJS 10.30 and our Shopify tags
//!   (`createThemeEngine(new Map()).parse(...)`). Here the `liquid` crate parses it with the same
//!   tag set (LiquidJS's built-in tags that the crate also has, plus our Shopify tags made
//!   lenient) and any filter name (LiquidJS runs with `strictFilters: false`). The crate's grammar
//!   is stricter than LiquidJS's reader, so: crate parses → saved here; crate refuses → the call
//!   hands back and TS writes LiquidJS's own error message (the crate's messages differ).
//!   Not proven, only argued: a file the crate reads that LiquidJS refuses. The cases found are
//!   guarded (quoted `render`/`include` names holding Liquid; LiquidJS-only tags such as `liquid`,
//!   `echo`, `#` fail in the crate and hand back; `ifchanged`, which only the crate knows, is not
//!   registered). Deep nesting hands back before the crate runs (its parser recurses).
use liquid_core::parser::{BlockReflection, FilterArguments, FilterReflection, Language, ParameterReflection, ParseBlock, ParseFilter, ParseTag, TagBlock, TagReflection, TagTokenIter};
use liquid_core::{Filter, Renderable, Runtime, ValueView};
use std::collections::BTreeSet;
use std::sync::OnceLock;

/// One thing wrong in a file. Lines and columns start at 1 (UTF-16 columns, like the TS).
#[derive(Debug, Clone)]
pub struct Problem {
    pub line: usize,
    pub column: usize,
    pub message: String,
}

/// Why a check could not be decided here (the caller hands back to TS).
#[derive(Debug)]
pub struct Undecided(pub String);

fn is_js_ws_unit(u: u16) -> bool {
    char::from_u32(u as u32).is_some_and(super::ai_client::is_js_ws)
}

/// `positionAt` over UTF-16 units.
fn position_at(t: &[u16], offset: usize) -> (usize, usize) {
    let mut line = 1;
    let mut line_start = 0;
    let end = offset.min(t.len());
    for (i, &u) in t.iter().enumerate().take(end) {
        if u == b'\n' as u16 {
            line += 1;
            line_start = i + 1;
        }
    }
    (line, end - line_start + 1)
}

fn u16_index_of(t: &[u16], needle: &[u16], from: usize) -> Option<usize> {
    if from > t.len() {
        return None;
    }
    if needle.is_empty() {
        return Some(from);
    }
    t[from..].windows(needle.len()).position(|w| w == needle).map(|p| p + from)
}

// ---- JSON (`readJson` / `checkJson`) --------------------------------------------------------------

/// Deeper than this, JS overflows its stack inside `readJson` (a 500 in TS): hand back.
const JSON_DEPTH_MAX: usize = 1000;

enum JsonStop {
    At(usize, &'static str),
    TooDeep,
}

struct JsonReader<'a> {
    t: &'a [u16],
    i: usize,
    loose: bool,
    depth: usize,
}

const Q: u16 = b'"' as u16;

impl JsonReader<'_> {
    fn at(&self, i: usize) -> Option<u16> {
        self.t.get(i).copied()
    }
    fn is(&self, i: usize, c: u8) -> bool {
        self.at(i) == Some(c as u16)
    }
    fn fail<T>(&self, msg: &'static str) -> Result<T, JsonStop> {
        Err(JsonStop::At(self.i, msg))
    }
    fn space(&mut self) -> Result<(), JsonStop> {
        loop {
            let ch = self.at(self.i);
            if matches!(ch, Some(0x20 | 0x09 | 0x0a | 0x0d)) {
                self.i += 1;
            } else if self.loose && self.is(self.i, b'/') && self.is(self.i + 1, b'*') {
                match u16_index_of(self.t, &[b'*' as u16, b'/' as u16], self.i + 2) {
                    None => return self.fail("Comment is not closed"),
                    Some(end) => self.i = end + 2,
                }
            } else if self.loose && self.is(self.i, b'/') && self.is(self.i + 1, b'/') {
                match u16_index_of(self.t, &[b'\n' as u16], self.i + 2) {
                    None => self.i = self.t.len(),
                    Some(end) => self.i = end + 1,
                }
            } else {
                return Ok(());
            }
        }
    }
    fn string(&mut self) -> Result<(), JsonStop> {
        self.i += 1;
        while self.i < self.t.len() {
            let ch = self.t[self.i];
            if ch == Q {
                self.i += 1;
                return Ok(());
            }
            if ch == b'\n' as u16 {
                return self.fail("Text is not closed: add the closing \"");
            }
            self.i += if ch == b'\\' as u16 { 2 } else { 1 };
        }
        self.fail("Text is not closed: add the closing \"")
    }
    fn digits(&self, from: usize) -> usize {
        let mut j = from;
        while self.at(j).is_some_and(|u| (b'0' as u16..=b'9' as u16).contains(&u)) {
            j += 1;
        }
        j - from
    }
    /// `/^(true|false|null|-?\d+(\.\d+)?([eE][+-]?\d+)?)/` at `i`: the match length.
    fn literal_len(&self) -> Option<usize> {
        let rest = &self.t[self.i.min(self.t.len())..];
        for w in ["true", "false", "null"] {
            let wu: Vec<u16> = w.encode_utf16().collect();
            if rest.starts_with(&wu) {
                return Some(wu.len());
            }
        }
        let mut j = self.i;
        if self.is(j, b'-') {
            j += 1;
        }
        let d = self.digits(j);
        if d == 0 {
            return None;
        }
        j += d;
        if self.is(j, b'.') {
            let f = self.digits(j + 1);
            if f > 0 {
                j += 1 + f;
            }
        }
        if self.is(j, b'e') || self.is(j, b'E') {
            let mut k = j + 1;
            if self.is(k, b'+') || self.is(k, b'-') {
                k += 1;
            }
            let e = self.digits(k);
            if e > 0 {
                j = k + e;
            }
        }
        Some(j - self.i)
    }
    fn literal(&mut self) -> Result<(), JsonStop> {
        match self.literal_len() {
            Some(n) => {
                self.i += n;
                Ok(())
            }
            None => self.fail(if self.i >= self.t.len() { "The file ends too early" } else { "Expected a value" }),
        }
    }
    fn value(&mut self) -> Result<(), JsonStop> {
        self.space()?;
        match self.at(self.i) {
            Some(c) if c == b'{' as u16 => self.nested(true),
            Some(c) if c == b'[' as u16 => self.nested(false),
            Some(Q) => self.string(),
            _ => self.literal(),
        }
    }
    fn nested(&mut self, object: bool) -> Result<(), JsonStop> {
        self.depth += 1;
        if self.depth > JSON_DEPTH_MAX {
            return Err(JsonStop::TooDeep);
        }
        let r = if object { self.object() } else { self.array() };
        self.depth -= 1;
        r
    }
    fn object(&mut self) -> Result<(), JsonStop> {
        self.i += 1;
        self.space()?;
        if self.is(self.i, b'}') {
            self.i += 1;
            return Ok(());
        }
        loop {
            self.space()?;
            if self.loose && self.is(self.i, b'}') {
                self.i += 1;
                return Ok(());
            }
            if self.at(self.i) != Some(Q) {
                return self.fail("Expected a property name in double quotes");
            }
            self.string()?;
            self.space()?;
            if !self.is(self.i, b':') {
                return self.fail("Expected \":\" after property name");
            }
            self.i += 1;
            self.value()?;
            self.space()?;
            if self.is(self.i, b',') {
                self.i += 1;
                continue;
            }
            if self.is(self.i, b'}') {
                self.i += 1;
                return Ok(());
            }
            return self.fail("Expected \",\" after property value");
        }
    }
    fn array(&mut self) -> Result<(), JsonStop> {
        self.i += 1;
        self.space()?;
        if self.is(self.i, b']') {
            self.i += 1;
            return Ok(());
        }
        loop {
            self.space()?;
            if self.loose && self.is(self.i, b']') {
                self.i += 1;
                return Ok(());
            }
            self.value()?;
            self.space()?;
            if self.is(self.i, b',') {
                self.i += 1;
                continue;
            }
            if self.is(self.i, b']') {
                self.i += 1;
                return Ok(());
            }
            return self.fail("Expected \",\" between items");
        }
    }
}

fn check_json_u16(t: &[u16], loose: bool) -> Result<Option<Problem>, Undecided> {
    let mut r = JsonReader { t, i: 0, loose, depth: 0 };
    let res = r.value().and_then(|_| {
        r.space()?;
        if r.i < t.len() {
            return r.fail("Unexpected text after the end");
        }
        Ok(())
    });
    match res {
        Ok(()) => Ok(None),
        Err(JsonStop::TooDeep) => Err(Undecided("JSON nested deeper than JS's stack (TS answers)".into())),
        Err(JsonStop::At(stop, msg)) => {
            let mut at = stop;
            while at > 0 && t.get(at - 1).is_some_and(|&u| is_js_ws_unit(u)) {
                at -= 1;
            }
            let (line, column) = position_at(t, at);
            Ok(Some(Problem { line, column, message: msg.to_string() }))
        }
    }
}

/// `checkJson(text, { loose })`: at most one problem.
pub fn check_json(text: &str, loose: bool) -> Result<Option<Problem>, Undecided> {
    let t: Vec<u16> = text.encode_utf16().collect();
    check_json_u16(&t, loose)
}

// ---- CSS (`checkCss`) -----------------------------------------------------------------------------

pub fn check_css(text: &str) -> Option<Problem> {
    let t: Vec<u16> = text.encode_utf16().collect();
    let mut open: Vec<usize> = Vec::new();
    let mut i = 0;
    let p = |at: usize, m: &str| {
        let (line, column) = position_at(&t, at);
        Some(Problem { line, column, message: m.to_string() })
    };
    while i < t.len() {
        let ch = t[i];
        if ch == b'/' as u16 && t.get(i + 1) == Some(&(b'*' as u16)) {
            match u16_index_of(&t, &[b'*' as u16, b'/' as u16], i + 2) {
                None => return p(i, "Comment is not closed"),
                Some(end) => i = end + 1,
            }
        } else if ch == b'"' as u16 || ch == b'\'' as u16 {
            let end = u16_index_of(&t, &[ch], i + 1);
            let line = u16_index_of(&t, &[b'\n' as u16], i + 1);
            match (end, line) {
                (None, _) => return p(i, "Text is not closed"),
                (Some(e), Some(l)) if l < e => return p(i, "Text is not closed"),
                (Some(e), _) => i = e,
            }
        } else if ch == b'{' as u16 {
            open.push(i);
        } else if ch == b'}' as u16 {
            if open.pop().is_none() {
                return p(i, "This \"}\" has no matching \"{\"");
            }
        }
        i += 1;
    }
    open.pop().and_then(|last| p(last, "This \"{\" is never closed"))
}

// ---- Liquid (`checkLiquid`) -----------------------------------------------------------------------

/// JS `\s` as a class (Rust's `\s` is Unicode White_Space, which differs at U+0085 and U+FEFF).
const JS_WS: &str = r"[\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";

fn tag_re() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| {
        regex::Regex::new(&format!(r"\{{%-?{JS_WS}*([A-Za-z0-9_]+)?(?s:.)*?-?%\}}|\{{\{{(?s:.)*?\}}\}}|\{{%-?|\{{\{{")).expect("tag regex")
    })
}

fn endschema_re() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| regex::Regex::new(&format!(r"\{{%-?{JS_WS}*endschema{JS_WS}*-?%\}}")).expect("endschema regex"))
}

fn schema_open_re() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| regex::Regex::new(&format!(r"\{{%-?{JS_WS}*schema{JS_WS}*-?%\}}")).expect("schema regex"))
}

/// Liquid tags that need an end tag (`BLOCK_TAGS`; only membership is used).
const BLOCK_TAGS: [&str; 15] = ["if", "unless", "case", "for", "tablerow", "capture", "form", "paginate", "comment", "doc", "raw", "schema", "style", "stylesheet", "javascript"];

/// Names JS's `in` finds on `Object.prototype` (`'constructor' in BLOCK_TAGS` is true): hand back.
const PROTO_NAMES: [&str; 12] = ["constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__", "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString"];

/// UTF-16 offset of byte offset `b` in `s`.
fn u16_at(s: &str, b: usize) -> usize {
    s[..b].encode_utf16().count()
}

/// `checkLiquid`, plus the deepest block nesting seen (for the crate's recursion guard).
pub fn check_liquid(text: &str) -> Result<(Option<Problem>, usize), Undecided> {
    let t: Vec<u16> = text.encode_utf16().collect();
    let pos = |b: usize| position_at(&t, u16_at(text, b));
    let mut stack: Vec<(String, usize)> = Vec::new();
    let mut deepest = 0usize;
    for m in tag_re().captures_iter(text) {
        let whole = m.get(0).expect("match");
        let w = whole.as_str();
        let start = whole.start();
        if w == "{%" || w == "{%-" || w == "{{" {
            let closer = if w.starts_with("{{") { "}}" } else { "%}" };
            let (line, column) = pos(start);
            return Ok((Some(Problem { line, column, message: format!("Add the closing {closer}") }), deepest));
        }
        if w.starts_with("{{") {
            continue;
        }
        let name = m.get(1).map(|g| g.as_str()).unwrap_or("");
        if PROTO_NAMES.contains(&name) || name.strip_prefix("end").is_some_and(|o| PROTO_NAMES.contains(&o)) {
            return Err(Undecided("a tag named like an Object.prototype key (JS `in`)".into()));
        }
        if let Some((top, _)) = stack.last() {
            if top == "raw" || top == "comment" || top == "doc" {
                if name == format!("end{top}") {
                    stack.pop();
                }
                continue;
            }
        }
        if BLOCK_TAGS.contains(&name) {
            stack.push((name.to_string(), start));
            deepest = deepest.max(stack.len());
            if name == "schema" {
                let after = whole.end();
                if let Some(end) = endschema_re().find(&text[after..]) {
                    let body = &text[after..after + end.start()];
                    if let Some(problem) = check_json(body, true)? {
                        let (sl, sc) = pos(after);
                        return Ok((
                            Some(Problem {
                                line: sl + problem.line - 1,
                                column: if problem.line == 1 { sc + problem.column - 1 } else { problem.column },
                                message: format!("Schema: {}", problem.message),
                            }),
                            deepest,
                        ));
                    }
                }
            }
            continue;
        }
        if let Some(opened) = name.strip_prefix("end") {
            if !BLOCK_TAGS.contains(&opened) {
                continue;
            }
            let top = stack.last().map(|(n, _)| n.clone());
            if top.as_deref() != Some(opened) {
                let message = match &top {
                    Some(t) => format!("Expected {{% end{t} %}} before {{% {name} %}}"),
                    None => format!("{{% {name} %}} has no matching {{% {opened} %}}"),
                };
                let (line, column) = pos(start);
                return Ok((Some(Problem { line, column, message }), deepest));
            }
            stack.pop();
        }
    }
    if let Some((name, at)) = stack.last() {
        let (line, column) = pos(*at);
        return Ok((Some(Problem { line, column, message: format!("{{% {name} %}} is never closed: add {{% end{name} %}}") }), deepest));
    }
    Ok((None, deepest))
}

/// `codeLanguage`'s extension: after the last dot, lower-cased (the whole path when none).
fn extension(path: &str) -> String {
    match path.rfind('.') {
        Some(i) => path[i + 1..].to_lowercase(),
        None => path.to_lowercase(),
    }
}

/// `checkCode`: the problems Edit code shows for a file, by its language; plus the Liquid
/// nesting depth (0 for other files).
pub fn check_code(path: &str, text: &str) -> Result<(Option<Problem>, usize), Undecided> {
    match extension(path).as_str() {
        "json" => Ok((check_json(text, true)?, 0)),
        "css" | "scss" => Ok((check_css(text), 0)),
        "liquid" => check_liquid(text),
        _ => Ok((None, 0)),
    }
}

/// `withoutSchema`: the source without its last `{% schema %}…{% endschema %}` span.
pub fn without_schema(source: &str) -> String {
    let Some(close) = endschema_re().find_iter(source).last() else { return source.to_string() };
    let Some(open) = schema_open_re().find_iter(&source[..close.start()]).last() else { return source.to_string() };
    format!("{}{}", &source[..open.start()], &source[close.end()..])
}

// ---- The crate parse --------------------------------------------------------------------------------

#[derive(Debug)]
struct Empty;
impl Renderable for Empty {
    fn render_to(&self, _w: &mut dyn std::io::Write, _r: &dyn Runtime) -> liquid_core::Result<()> {
        Ok(())
    }
}

#[derive(Debug)]
struct NoFilter;
impl std::fmt::Display for NoFilter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("any")
    }
}
impl Filter for NoFilter {
    fn evaluate(&self, _input: &dyn ValueView, _r: &dyn Runtime) -> liquid_core::Result<liquid_core::Value> {
        Ok(liquid_core::Value::Nil)
    }
}

/// Any filter name with any arguments (LiquidJS `strictFilters: false` reads unknown filters).
#[derive(Clone)]
struct AnyFilter(String);
impl FilterReflection for AnyFilter {
    fn name(&self) -> &str {
        &self.0
    }
    fn description(&self) -> &str {
        ""
    }
    fn positional_parameters(&self) -> &'static [ParameterReflection] {
        &[]
    }
    fn keyword_parameters(&self) -> &'static [ParameterReflection] {
        &[]
    }
}
impl ParseFilter for AnyFilter {
    fn parse(&self, args: FilterArguments) -> liquid_core::Result<Box<dyn Filter>> {
        let FilterArguments { positional, keyword } = args;
        positional.for_each(drop);
        keyword.for_each(drop);
        Ok(Box::new(NoFilter))
    }
    fn reflection(&self) -> &dyn FilterReflection {
        self
    }
}

/// Our Shopify tags with no body (`section`, `sections`, `content_for`, `layout`, the nonce tag):
/// LiquidJS reads their arguments leniently, so any arguments the grammar takes are fine.
#[derive(Clone)]
struct LooseTag(&'static str);
impl TagReflection for LooseTag {
    fn tag(&self) -> &str {
        self.0
    }
    fn description(&self) -> &str {
        ""
    }
}
impl ParseTag for LooseTag {
    fn parse(&self, args: TagTokenIter, _o: &Language) -> liquid_core::Result<Box<dyn Renderable>> {
        args.for_each(drop);
        Ok(Box::new(Empty))
    }
    fn reflection(&self) -> &dyn TagReflection {
        self
    }
}

/// Block tags whose body is parsed (`form`, `paginate`, `style`, `stylesheet`, `javascript`) or
/// skipped unparsed up to the first end tag (`schema`, `doc`: LiquidJS's `SkipTag`).
#[derive(Clone)]
struct OwnBlock {
    start: &'static str,
    end: &'static str,
    parse_body: bool,
}
impl BlockReflection for OwnBlock {
    fn start_tag(&self) -> &str {
        self.start
    }
    fn end_tag(&self) -> &str {
        self.end
    }
    fn description(&self) -> &str {
        ""
    }
}
impl ParseBlock for OwnBlock {
    fn parse(&self, args: TagTokenIter, mut block: TagBlock, options: &Language) -> liquid_core::Result<Box<dyn Renderable>> {
        args.for_each(drop);
        if self.parse_body {
            block.parse_all(options)?;
        } else {
            while block.next()?.is_some() {}
        }
        block.assert_empty();
        Ok(Box::new(Empty))
    }
    fn reflection(&self) -> &dyn BlockReflection {
        self
    }
}

fn own_block(start: &'static str, end: &'static str, parse_body: bool) -> Box<dyn ParseBlock> {
    Box::new(OwnBlock { start, end, parse_body })
}

/// The tag set of `createThemeEngine` the crate can read.
fn language(filters: &BTreeSet<String>) -> Language {
    use liquid_lib::stdlib as s;
    let mut l = Language::empty();
    let tags: Vec<Box<dyn ParseTag>> = vec![
        Box::new(s::AssignTag),
        Box::new(s::BreakTag),
        Box::new(s::ContinueTag),
        Box::new(s::CycleTag),
        Box::new(s::IncludeTag),
        Box::new(s::IncrementTag),
        Box::new(s::DecrementTag),
        Box::new(s::RenderTag),
        Box::new(LooseTag("section")),
        Box::new(LooseTag("sections")),
        Box::new(LooseTag("content_for")),
        Box::new(LooseTag("layout")),
        Box::new(LooseTag("commerce_script_nonce")),
    ];
    for t in tags {
        let name = t.reflection().tag().to_string();
        l.tags.register(name, t);
    }
    let blocks: Vec<Box<dyn ParseBlock>> = vec![
        Box::new(s::RawBlock),
        Box::new(s::IfBlock),
        Box::new(s::UnlessBlock),
        Box::new(s::ForBlock),
        Box::new(s::TableRowBlock),
        Box::new(s::CaseBlock),
        Box::new(s::CaptureBlock),
        Box::new(s::CommentBlock),
        own_block("form", "endform", true),
        own_block("paginate", "endpaginate", true),
        own_block("style", "endstyle", true),
        own_block("stylesheet", "endstylesheet", true),
        own_block("javascript", "endjavascript", true),
        own_block("schema", "endschema", false),
        own_block("doc", "enddoc", false),
    ];
    for b in blocks {
        let name = b.reflection().start_tag().to_string();
        l.blocks.register(name, b);
    }
    for f in filters {
        l.filters.register(f.clone(), Box::new(AnyFilter(f.clone())));
    }
    l
}

fn filter_name_re() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| regex::Regex::new(r"\|[ \t\r\n]*([A-Za-z_\-][A-Za-z0-9_\-]*)").expect("filter regex"))
}

fn quoted_partial_re() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| regex::Regex::new(r#"\{%-?\s*(?:render|include)\s+(?:"([^"]*)"|'([^']*)')"#).expect("partial regex"))
}

/// Distinct filter names one file may bring before the parse hands back.
const FILTER_NAMES_MAX: usize = 400;
/// Block nesting and bracket nesting the crate's recursive parser is given.
const NESTING_MAX: usize = 100;

fn bracket_depth(text: &str) -> usize {
    let (mut d, mut most) = (0usize, 0usize);
    for c in text.chars() {
        match c {
            '[' | '(' => {
                d += 1;
                most = most.max(d);
            }
            ']' | ')' => d = d.saturating_sub(1),
            _ => {}
        }
    }
    most
}

/// The theme engine's own parse of a Liquid file (`createThemeEngine(new Map()).parse(
/// normalizeLiquid(withoutSchema(body)))`): Ok when it reads, Undecided when TS must decide (and
/// word the error). `normalizeLiquid` is left out on purpose: dropping a comma before
/// `powered_by_link` cannot change whether a file reads, and its `{% liquid %}` rewrite only
/// touches a tag the crate does not have (it hands back).
pub fn liquid_parses(body: &str, block_depth: usize) -> Result<(), Undecided> {
    let source = without_schema(body);
    if block_depth > NESTING_MAX || bracket_depth(&source) > NESTING_MAX {
        return Err(Undecided("Liquid nested too deeply for the crate parser".into()));
    }
    for c in quoted_partial_re().captures_iter(&source) {
        let name = c.get(1).or_else(|| c.get(2)).map(|g| g.as_str()).unwrap_or("");
        if name.contains('{') {
            return Err(Undecided("a quoted render/include name holding Liquid (LiquidJS parses it)".into()));
        }
    }
    let filters: BTreeSet<String> = filter_name_re().captures_iter(&source).filter_map(|c| c.get(1).map(|g| g.as_str().to_string())).collect();
    if filters.len() > FILTER_NAMES_MAX {
        return Err(Undecided("too many filter names".into()));
    }
    let lang = language(&filters);
    let parsed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| liquid_core::parser::parse(&source, &lang).map(|_| ())));
    match parsed {
        Ok(Ok(())) => Ok(()),
        Ok(Err(e)) => Err(Undecided(format!("the liquid crate refuses it (TS words LiquidJS's error): {}", e.to_string().lines().next().unwrap_or("")))),
        Err(_) => Err(Undecided("the liquid crate panicked".into())),
    }
}

/// `codeProblems(path, body)`: None when the file can be saved, the first problem otherwise.
pub fn code_problems(path: &str, body: &str) -> Result<Option<Problem>, Undecided> {
    let (found, depth) = check_code(path, body)?;
    if found.is_some() || !path.ends_with(".liquid") {
        return Ok(found);
    }
    liquid_parses(body, depth)?;
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_problems_like_ts() {
        assert!(check_json("{\"a\": 1}", false).unwrap().is_none());
        let p = check_json("{\"a\": 1,}", false).unwrap().unwrap();
        assert_eq!((p.line, p.column, p.message.as_str()), (1, 9, "Expected a property name in double quotes"));
        assert!(check_json("{\"a\": 1,}", true).unwrap().is_none());
        let p = check_json("{\n  \"a\": tru\n}", false).unwrap().unwrap();
        assert_eq!(p.message, "Expected a value");
        let p = check_json("", false).unwrap().unwrap();
        assert_eq!(p.message, "The file ends too early");
        let p = check_json("[1 2]", false).unwrap().unwrap();
        assert_eq!((p.column, p.message.as_str()), (3, "Expected \",\" between items"));
    }

    #[test]
    fn css_problems_like_ts() {
        assert!(check_css("a { b: c }").is_none());
        assert_eq!(check_css("a { b: c").unwrap().message, "This \"{\" is never closed");
        assert_eq!(check_css("}").unwrap().message, "This \"}\" has no matching \"{\"");
        assert_eq!(check_css("/* x").unwrap().message, "Comment is not closed");
    }

    #[test]
    fn liquid_checks_like_ts() {
        let (p, _) = check_liquid("{% if a %}x").unwrap();
        assert_eq!(p.unwrap().message, "{% if %} is never closed: add {% endif %}");
        let (p, _) = check_liquid("{% for x in y %}{% endif %}").unwrap();
        assert_eq!(p.unwrap().message, "Expected {% endfor %} before {% endif %}");
        let (p, _) = check_liquid("a {{ b").unwrap();
        let p = p.unwrap();
        assert_eq!((p.column, p.message.as_str()), (3, "Add the closing }}"));
        let (p, _) = check_liquid("{% schema %}\n{ \"a\": }\n{% endschema %}").unwrap();
        assert_eq!(p.unwrap().message, "Schema: Expected a value");
        assert!(check_liquid("{% raw %}{% if %}{% endraw %}").unwrap().0.is_none());
    }

    #[test]
    fn crate_parse_reads_shopify_sections() {
        let src = "{% form 'product', product, class: 'f' %}{{ product.title | escape | t: count: 2 }}{% endform %}\n{% render 'icon', size: 2 %}{% section 'x' %}{% content_for 'blocks' %}{% schema %}{\"a\":1}{% endschema %}";
        assert!(liquid_parses(src, 1).is_ok());
        assert!(liquid_parses("{% liquid\n echo 'x'\n%}", 0).is_err());
        assert!(liquid_parses("{% ifchanged %}x{% endifchanged %}", 1).is_err());
        assert!(liquid_parses("{% render '{{ x' %}", 0).is_err());
    }
}

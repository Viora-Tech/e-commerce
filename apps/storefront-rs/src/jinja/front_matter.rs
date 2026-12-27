//! The front matter of a `.section` file (docs/theme-format.md §1): text → typed `SectionSchema`
//! plus plain-words errors with line and column. A line-for-line port of
//! `packages/theme-format/src/{tokens,labels,front-matter}.ts`: the same grammar, the same
//! messages, the same columns (counted in UTF-16 units like JavaScript), checked against the
//! TS parser's own output by the shared fixtures in `packages/theme-format/test/fixtures`.

use crate::liquid::value::{num_to_string, str_to_number};
use indexmap::IndexMap;
use serde_json::{json, Map, Value as Json};

/// How many of `SETTING_TYPES` are ours (`OWN_SETTING_TYPES`).
const OWN_TYPES: usize = 14;
pub const SETTING_TYPES: [&str; 25] = [
    "text", "textarea", "richtext", "number", "range", "checkbox", "select", "color", "image", "link", "product", "collection", "menu", "video",
    // Shopify's own types (`SHOPIFY_SETTING_TYPES`), so a converted Shopify section keeps its
    // settings as they are. Error messages suggest only the first 14 (ours).
    "url", "inline_richtext", "html", "color_scheme", "font_picker", "product_list", "collection_list", "blog", "article", "page", "video_url",
];

/// A plain value written in the front matter: quoted text, a number, true/false or a bare word.
#[derive(Clone, Debug, PartialEq)]
pub enum SettingValue {
    Str(String),
    Num(f64),
    Bool(bool),
}

impl SettingValue {
    /// JavaScript `String(value)`.
    pub fn js(&self) -> String {
        match self {
            SettingValue::Str(s) => s.clone(),
            SettingValue::Num(n) => num_to_string(*n),
            SettingValue::Bool(b) => b.to_string(),
        }
    }
    pub fn to_json(&self) -> Json {
        match self {
            SettingValue::Str(s) => Json::String(s.clone()),
            SettingValue::Num(n) => num_json(*n),
            SettingValue::Bool(b) => Json::Bool(*b),
        }
    }
}

/// A number as JSON the way `JSON.stringify` writes it (whole numbers without `.0`).
pub fn num_json(n: f64) -> Json {
    if n.fract() == 0.0 && n.abs() < 9.0e15 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct SelectOption {
    pub value: SettingValue,
    pub label: String,
}

/// Show the field only when another setting matches (`visibleIf`).
#[derive(Clone, Debug, PartialEq)]
pub enum VisibleIf {
    Is(String, SettingValue),
    Not(String, SettingValue),
    Set(String),
}

impl VisibleIf {
    pub fn field(&self) -> &str {
        match self {
            VisibleIf::Is(f, _) | VisibleIf::Not(f, _) | VisibleIf::Set(f) => f,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct SettingField {
    pub key: String,
    pub kind: String,
    pub label: String,
    pub default: Option<SettingValue>,
    pub options: Option<Vec<SelectOption>>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub unit: Option<String>,
    pub info: Option<String>,
    pub placeholder: Option<String>,
    pub visible_if: Option<VisibleIf>,
    /// 1-based line in the file.
    pub line: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BlockDef {
    pub kind: String,
    pub label: String,
    pub max: Option<f64>,
    pub min: Option<f64>,
    pub settings: Vec<SettingField>,
    pub line: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Preset {
    pub name: String,
    pub blocks: Vec<String>,
    pub settings: IndexMap<String, SettingValue>,
    pub line: usize,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct SectionSchema {
    pub name: String,
    pub description: Option<String>,
    pub limit: Option<f64>,
    pub max_blocks: Option<f64>,
    pub settings: Vec<SettingField>,
    pub blocks: Vec<BlockDef>,
    pub presets: Vec<Preset>,
}

/// A problem in the file, in plain words. Line and column are 1-based.
#[derive(Clone, Debug, PartialEq)]
pub struct FormatError {
    pub line: usize,
    pub column: usize,
    pub message: String,
}

pub struct ParseResult {
    pub schema: SectionSchema,
    pub errors: Vec<FormatError>,
}

// ---------------------------------------------------------------------------------------------
// JSON in the TS shapes (for the shared fixtures and the editor).

impl SettingField {
    pub fn to_json(&self) -> Json {
        let mut o = Map::new();
        o.insert("key".into(), json!(self.key));
        o.insert("type".into(), json!(self.kind));
        o.insert("label".into(), json!(self.label));
        if let Some(d) = &self.default {
            o.insert("default".into(), d.to_json());
        }
        if let Some(opts) = &self.options {
            o.insert("options".into(), Json::Array(opts.iter().map(|x| json!({"value": x.value.to_json(), "label": x.label})).collect()));
        }
        for (k, v) in [("min", self.min), ("max", self.max), ("step", self.step)] {
            if let Some(v) = v {
                o.insert(k.into(), num_json(v));
            }
        }
        for (k, v) in [("unit", &self.unit), ("info", &self.info), ("placeholder", &self.placeholder)] {
            if let Some(v) = v {
                o.insert(k.into(), json!(v));
            }
        }
        if let Some(v) = &self.visible_if {
            o.insert(
                "visibleIf".into(),
                match v {
                    VisibleIf::Is(f, x) => json!({"field": f, "is": x.to_json()}),
                    VisibleIf::Not(f, x) => json!({"field": f, "not": x.to_json()}),
                    VisibleIf::Set(f) => json!({"field": f, "empty": false}),
                },
            );
        }
        o.insert("line".into(), json!(self.line));
        Json::Object(o)
    }
}

impl SectionSchema {
    pub fn to_json(&self) -> Json {
        let mut o = Map::new();
        o.insert("name".into(), json!(self.name));
        if let Some(d) = &self.description {
            o.insert("description".into(), json!(d));
        }
        if let Some(l) = self.limit {
            o.insert("limit".into(), num_json(l));
        }
        if let Some(m) = self.max_blocks {
            o.insert("maxBlocks".into(), num_json(m));
        }
        o.insert("settings".into(), Json::Array(self.settings.iter().map(SettingField::to_json).collect()));
        o.insert(
            "blocks".into(),
            Json::Array(
                self.blocks
                    .iter()
                    .map(|b| {
                        let mut bo = Map::new();
                        bo.insert("type".into(), json!(b.kind));
                        bo.insert("label".into(), json!(b.label));
                        if let Some(m) = b.max {
                            bo.insert("max".into(), num_json(m));
                        }
                        if let Some(m) = b.min {
                            bo.insert("min".into(), num_json(m));
                        }
                        bo.insert("settings".into(), Json::Array(b.settings.iter().map(SettingField::to_json).collect()));
                        bo.insert("line".into(), json!(b.line));
                        Json::Object(bo)
                    })
                    .collect(),
            ),
        );
        o.insert(
            "presets".into(),
            Json::Array(
                self.presets
                    .iter()
                    .map(|p| {
                        let settings: Map<String, Json> = p.settings.iter().map(|(k, v)| (k.clone(), v.to_json())).collect();
                        json!({"name": p.name, "blocks": p.blocks, "settings": settings, "line": p.line})
                    })
                    .collect(),
            ),
        );
        Json::Object(o)
    }
}

impl FormatError {
    pub fn to_json(&self) -> Json {
        json!({"line": self.line, "column": self.column, "message": self.message})
    }
}

// ---------------------------------------------------------------------------------------------
// Text helpers: JavaScript string rules (UTF-16 columns, `\s`, `trimEnd`).

/// Length in UTF-16 units (JavaScript `.length`).
pub fn u16len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// JavaScript `\s` / `trim` whitespace.
pub fn js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

pub fn js_trim_end(s: &str) -> &str {
    s.trim_end_matches(js_ws)
}
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}

/// A setting key as words a merchant reads: `show_badge` → "Show badge", `textPosition` → "Text
/// position" (`autoLabel`).
pub fn auto_label(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    let mut spaced = String::with_capacity(key.len() + 4);
    for (i, c) in chars.iter().enumerate() {
        spaced.push(*c);
        // `([a-z0-9])([A-Z])` → `$1 $2`; JS replace does not re-scan the inserted text, so "aBC"
        // becomes "a BC" (the B is consumed), as here.
        if (c.is_ascii_lowercase() || c.is_ascii_digit()) && chars.get(i + 1).is_some_and(|n| n.is_ascii_uppercase()) {
            spaced.push(' ');
        }
    }
    let mut collapsed = String::with_capacity(spaced.len());
    let mut in_run = false;
    for c in spaced.chars() {
        if c == '_' || c == '-' {
            if !in_run {
                collapsed.push(' ');
            }
            in_run = true;
        } else {
            collapsed.push(c);
            in_run = false;
        }
    }
    let words = js_trim(&collapsed).to_lowercase();
    let mut it = words.chars();
    match it.next() {
        Some(first) => first.to_uppercase().collect::<String>() + it.as_str(),
        None => key.to_string(),
    }
}

/// `text` without its `#` comment (`stripComment`): a `#` counts only at the start or after a
/// space, outside quotes.
pub fn strip_comment(text: &str) -> &str {
    let mut quoted = false;
    let mut prev: Option<char> = None;
    let mut skip = false;
    for (i, c) in text.char_indices() {
        if skip {
            skip = false;
            prev = Some(c);
            continue;
        }
        if quoted && c == '\\' {
            skip = true;
        } else if c == '"' {
            quoted = !quoted;
        } else if !quoted && c == '#' && (i == 0 || prev.is_some_and(js_ws)) {
            return &text[..i];
        }
        prev = Some(c);
    }
    text
}

// ---------------------------------------------------------------------------------------------
// The tokenizer (`tokens.ts`).

#[derive(Clone, Debug, PartialEq)]
pub enum Tok {
    Str(String),
    Num(f64),
    Word(String),
    Punct(&'static str),
}

#[derive(Clone, Debug)]
pub struct Token {
    pub tok: Tok,
    /// UTF-16 offsets into the tokenized text.
    pub col: usize,
    pub end: usize,
    /// Byte offset of `end`.
    pub end_byte: usize,
}

pub struct TokenError {
    pub col: usize,
    pub message: String,
}

/// The longest match of `^-?\d+(?:\.\d+)?(?![A-Za-z_])` at the start of `s`, with JavaScript's
/// backtracking ("12a" matches "1"), as a byte length.
fn number_at(s: &[u8]) -> Option<usize> {
    let mut i = 0;
    if s.first() == Some(&b'-') {
        i = 1;
    }
    let digits_start = i;
    while i < s.len() && s[i].is_ascii_digit() {
        i += 1;
    }
    let int_end = i;
    if int_end == digits_start {
        return None;
    }
    let ok = |end: usize| !s.get(end).is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_');
    // With the fraction first (greedy), longest to shortest.
    if s.get(int_end) == Some(&b'.') {
        let mut j = int_end + 1;
        while j < s.len() && s[j].is_ascii_digit() {
            j += 1;
        }
        let mut end = j;
        while end > int_end + 1 {
            if ok(end) {
                return Some(end);
            }
            end -= 1;
        }
    }
    let mut end = int_end;
    while end > digits_start {
        if ok(end) {
            return Some(end);
        }
        end -= 1;
    }
    None
}

/// The tokens of `text`; columns are UTF-16 offsets into `text`. Stops at the first error.
pub fn tokenize(text: &str) -> (Vec<Token>, Option<TokenError>) {
    let mut tokens = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0usize; // byte index
    let mut col = 0usize; // UTF-16 index of `i`
    while i < bytes.len() {
        let c = text[i..].chars().next().unwrap_or(' ');
        if c == ' ' || c == '\t' {
            i += 1;
            col += 1;
            continue;
        }
        let start_col = col;
        if c == '"' {
            let mut out = String::new();
            i += 1;
            col += 1;
            loop {
                let Some(ch) = text[i..].chars().next() else {
                    return (tokens, Some(TokenError { col: start_col, message: "This text has no closing quote (\"). Add one at the end.".into() }));
                };
                if ch == '"' {
                    break;
                }
                if ch == '\\' {
                    let next = text[i + 1..].chars().next();
                    let e = match next {
                        Some('"') => '"',
                        Some('\\') => '\\',
                        Some('n') => '\n',
                        Some('t') => '\t',
                        _ => {
                            return (
                                tokens,
                                Some(TokenError {
                                    col,
                                    message: "Unknown escape. Inside quotes use \\\" for a quote, \\\\ for a backslash or \\n for a new line.".into(),
                                }),
                            )
                        }
                    };
                    out.push(e);
                    i += 2;
                    col += 2;
                } else {
                    out.push(ch);
                    i += ch.len_utf8();
                    col += ch.len_utf16();
                }
            }
            i += 1;
            col += 1;
            tokens.push(Token { tok: Tok::Str(out), col: start_col, end: col, end_byte: i });
            continue;
        }
        if text[i..].starts_with("..") {
            i += 2;
            col += 2;
            tokens.push(Token { tok: Tok::Punct(".."), col: start_col, end: col, end_byte: i });
            continue;
        }
        if let Some(p) = [":", ",", "(", ")", "="].into_iter().find(|p| p.starts_with(c)) {
            i += 1;
            col += 1;
            tokens.push(Token { tok: Tok::Punct(p), col: start_col, end: col, end_byte: i });
            continue;
        }
        if let Some(len) = number_at(&bytes[i..]) {
            let n = text[i..i + len].parse::<f64>().unwrap_or(f64::NAN);
            i += len;
            col += len;
            tokens.push(Token { tok: Tok::Num(n), col: start_col, end: col, end_byte: i });
            continue;
        }
        if c.is_ascii_alphanumeric() || c == '_' {
            let mut j = i + 1;
            while j < bytes.len() && (bytes[j].is_ascii_alphanumeric() || bytes[j] == b'_' || bytes[j] == b'-') {
                j += 1;
            }
            let w = text[i..j].to_string();
            col += j - i;
            i = j;
            tokens.push(Token { tok: Tok::Word(w), col: start_col, end: col, end_byte: i });
            continue;
        }
        return (tokens, Some(TokenError { col: start_col, message: format!("\"{c}\" is not expected here. Put text in double quotes.") }));
    }
    (tokens, None)
}

// ---------------------------------------------------------------------------------------------
// The parser (`front-matter.ts`).

const TOP_KEYS: [&str; 6] = ["name", "description", "limit", "settings", "blocks", "presets"];

fn type_words(t: &str) -> &'static str {
    match t {
        "text" | "textarea" => "a text",
        "richtext" => "a rich text",
        "number" => "a number",
        "range" => "a range",
        "checkbox" => "a checkbox",
        "select" => "a select",
        "color" => "a colour",
        "image" => "a picture",
        "link" => "a link",
        "product" => "a product",
        "collection" => "a collection",
        "menu" => "a menu",
        "video" => "a video",
        "url" => "a link",
        "inline_richtext" => "a rich text",
        "html" => "an HTML",
        "color_scheme" => "a colour scheme",
        "font_picker" => "a font",
        "product_list" => "a product list",
        "collection_list" => "a collection list",
        "blog" => "a blog",
        "article" => "an article",
        "page" => "a page",
        "video_url" => "a video link",
        _ => "a",
    }
}

fn capital(s: &str) -> String {
    let mut it = s.chars();
    match it.next() {
        Some(f) => f.to_uppercase().collect::<String>() + it.as_str(),
        None => String::new(),
    }
}

fn is_name(s: &str) -> bool {
    let mut it = s.chars();
    it.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') && it.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn is_color(s: &str) -> bool {
    let Some(hex) = s.strip_prefix('#') else { return false };
    matches!(hex.len(), 3 | 4 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit())
}

/// One line's parse failure: a column in that line's text and the message.
struct LineError {
    col: usize,
    message: String,
}

type R<T> = Result<T, LineError>;

fn err<T>(col: usize, message: impl Into<String>) -> R<T> {
    Err(LineError { col, message: message.into() })
}

struct Cursor {
    tokens: Vec<Token>,
    i: usize,
    line_end: usize,
}

impl Cursor {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.i)
    }
    fn next(&mut self) -> Option<Token> {
        let t = self.tokens.get(self.i).cloned();
        self.i += 1;
        t
    }
    fn done(&self) -> bool {
        self.i >= self.tokens.len()
    }
    fn col(&self) -> usize {
        self.peek().map_or(self.line_end, |t| t.col)
    }
    fn is_punct(&self, p: &str) -> bool {
        matches!(self.peek(), Some(Token { tok: Tok::Punct(x), .. }) if *x == p)
    }
    fn expect_punct(&mut self, p: &str, what: &str) -> R<()> {
        if !self.is_punct(p) {
            return err(self.col(), format!("Expected \"{p}\" {what}."));
        }
        self.i += 1;
        Ok(())
    }
    fn expect_word(&mut self, what: &str) -> R<(String, usize)> {
        match self.peek() {
            Some(Token { tok: Tok::Word(w), col, .. }) => {
                let out = (w.clone(), *col);
                self.i += 1;
                Ok(out)
            }
            _ => err(self.col(), format!("Expected {what}.")),
        }
    }
    fn expect_string(&mut self, what: &str) -> R<String> {
        match self.peek() {
            Some(Token { tok: Tok::Str(s), .. }) => {
                let out = s.clone();
                self.i += 1;
                Ok(out)
            }
            _ => err(self.col(), format!("Expected {what} in double quotes.")),
        }
    }
    fn expect_number(&mut self, what: &str) -> R<f64> {
        match self.peek() {
            Some(Token { tok: Tok::Num(n), .. }) => {
                let out = *n;
                self.i += 1;
                Ok(out)
            }
            _ => err(self.col(), format!("Expected {what}.")),
        }
    }
    /// A value token: (value, token col, the token was a quoted string).
    fn value(&mut self, what: &str) -> R<(SettingValue, usize, bool)> {
        let line_end = self.line_end;
        match self.next() {
            None => err(line_end, format!("Expected {what}.")),
            Some(Token { tok: Tok::Punct(_), col, .. }) => err(col, format!("Expected {what}.")),
            Some(Token { tok: Tok::Word(w), col, .. }) if w == "true" || w == "false" => Ok((SettingValue::Bool(w == "true"), col, false)),
            Some(Token { tok: Tok::Word(w), col, .. }) => Ok((SettingValue::Str(w), col, false)),
            Some(Token { tok: Tok::Str(s), col, .. }) => Ok((SettingValue::Str(s), col, true)),
            Some(Token { tok: Tok::Num(n), col, .. }) => Ok((SettingValue::Num(n), col, false)),
        }
    }
}

fn line_tokens(text: &str) -> R<Cursor> {
    let (tokens, error) = tokenize(text);
    if let Some(e) = error {
        return err(e.col, e.message);
    }
    Ok(Cursor { tokens, i: 0, line_end: u16len(text) })
}

fn select_options(c: &mut Cursor) -> R<Vec<SelectOption>> {
    let mut options: Vec<SelectOption> = Vec::new();
    while !c.is_punct(")") {
        let line_end = c.line_end;
        let t = c.next();
        let (value, col) = match t {
            None => return err(line_end, "Expected a choice, like select(left, center, right)."),
            Some(Token { tok: Tok::Punct(_), col, .. }) => return err(col, "Expected a choice, like select(left, center, right)."),
            Some(Token { tok: Tok::Num(n), col, .. }) => (SettingValue::Num(n), col),
            Some(Token { tok: Tok::Str(s) | Tok::Word(s), col, .. }) => (SettingValue::Str(s), col),
        };
        let label = if matches!(c.peek(), Some(Token { tok: Tok::Str(_), .. })) { c.expect_string("a label")? } else { auto_label(&value.js()) };
        if options.iter().any(|o| o.value.js() == value.js()) {
            return err(col, format!("The choice \"{}\" is listed twice.", value.js()));
        }
        options.push(SelectOption { value, label });
        if c.is_punct(",") {
            c.next();
        } else if !c.is_punct(")") {
            return err(c.col(), "Separate the choices with commas.");
        }
    }
    if options.is_empty() {
        return err(c.col(), "A select needs at least one choice: select(a, b).");
    }
    Ok(options)
}

fn range_args(c: &mut Cursor, field: &mut SettingField) -> R<()> {
    let min = c.expect_number("the smallest number, like 0..100")?;
    field.min = Some(min);
    c.expect_punct("..", "between the smallest and largest number (0..100)")?;
    let max = c.expect_number("the largest number, like 0..100")?;
    field.max = Some(max);
    if max <= min {
        return err(c.col(), "The largest number must be bigger than the smallest.");
    }
    while c.is_punct(",") {
        c.next();
        let (opt, col) = c.expect_word("step or unit")?;
        if opt == "step" {
            let step = c.expect_number("a step size, like step 5")?;
            field.step = Some(step);
            if step <= 0.0 {
                return err(col, "The step must be more than 0.");
            }
        } else if opt == "unit" {
            field.unit = Some(c.expect_string("a unit, like unit \"px\"")?);
        } else {
            return err(col, format!("\"{opt}\" is not a range option. Use step or unit."));
        }
    }
    Ok(())
}

/// Why `value` cannot be this field's value, or None when it can (`valueProblem`).
pub fn value_problem(field: &SettingField, value: &SettingValue) -> Option<String> {
    let t = field.kind.as_str();
    let kind = type_words(t);
    if matches!(t, "image" | "video" | "link" | "product_list" | "collection_list" | "blog" | "article" | "page") {
        return Some(format!("{} setting cannot have a default; the merchant picks it.", capital(kind)));
    }
    if t == "checkbox" {
        return if matches!(value, SettingValue::Bool(_)) { None } else { Some("The default for a checkbox must be true or false.".into()) };
    }
    if t == "number" || t == "range" {
        let SettingValue::Num(n) = value else { return Some(format!("The default for {kind} setting must be a number.")) };
        if let (Some(min), Some(max)) = (field.min, field.max) {
            if *n < min || *n > max {
                return Some(format!("The default {} is outside {}..{}.", num_to_string(*n), num_to_string(min), num_to_string(max)));
            }
        }
        return None;
    }
    if t == "select" {
        let opts = field.options.as_deref().unwrap_or(&[]);
        let ok = opts.iter().any(|o| o.value.js() == value.js());
        return if ok {
            None
        } else {
            Some(format!("\"{}\" is not one of the choices ({}).", value.js(), opts.iter().map(|o| o.value.js()).collect::<Vec<_>>().join(", ")))
        };
    }
    let SettingValue::Str(s) = value else { return Some(format!("The default for {kind} setting must be text in double quotes.")) };
    if t == "color" && !s.is_empty() && !is_color(s) {
        return Some("A colour must look like \"#1a2b3c\".".into());
    }
    None
}

fn new_field(key: &str, kind: &str, line: usize) -> SettingField {
    SettingField {
        key: key.to_string(),
        kind: kind.to_string(),
        label: auto_label(key),
        default: None,
        options: None,
        min: None,
        max: None,
        step: None,
        unit: None,
        info: None,
        placeholder: None,
        visible_if: None,
        line,
    }
}

/// One `name: type(args) = default, option…` line.
fn setting_line(text: &str, line: usize) -> R<SettingField> {
    let mut c = line_tokens(text)?;
    let (name, name_col) = c.expect_word("a setting name")?;
    if !is_name(&name) {
        return err(name_col, format!("\"{name}\" cannot be a name. Use letters, numbers and _ and start with a letter."));
    }
    c.expect_punct(":", "after the setting name")?;
    let all = SETTING_TYPES[..OWN_TYPES].join(", ");
    let (type_name, type_col) = match c.peek() {
        Some(Token { tok: Tok::Word(w), col, .. }) => (w.clone(), *col),
        _ => return err(c.col(), format!("Expected a setting type after \"{name}:\". Use one of: {all}.")),
    };
    c.next();
    if !SETTING_TYPES.contains(&type_name.as_str()) {
        return err(type_col, format!("\"{type_name}\" is not a setting type. Use one of: {all}."));
    }
    let t = type_name.as_str();
    let mut field = new_field(&name, t, line);
    if c.is_punct("(") {
        let open = c.next().map_or(0, |t| t.col);
        if t == "select" {
            field.options = Some(select_options(&mut c)?);
        } else if t == "range" || t == "number" {
            range_args(&mut c, &mut field)?;
        } else {
            return err(open, format!("{} setting takes nothing in brackets.", capital(type_words(t))));
        }
        c.expect_punct(")", "to close the brackets")?;
    } else if t == "select" {
        return err(c.col(), "A select needs its choices in brackets: select(left, center, right).");
    } else if t == "range" {
        return err(c.col(), "A range needs its limits in brackets: range(0..100).");
    }
    if c.is_punct("=") {
        c.next();
        let (value, col, quoted) = c.value("a default value after \"=\"")?;
        if matches!(t, "text" | "textarea" | "richtext" | "color") && !quoted {
            return err(col, format!("The default for {} setting must be text in double quotes.", type_words(t)));
        }
        if let Some(problem) = value_problem(&field, &value) {
            return err(col, problem);
        }
        field.default = Some(value);
    }
    while c.is_punct(",") {
        c.next();
        let (opt, col) = c.expect_word("an option: label, info, placeholder or when")?;
        match opt.as_str() {
            "label" => field.label = c.expect_string("the label")?,
            "info" => field.info = Some(c.expect_string("the help text")?),
            "placeholder" => field.placeholder = Some(c.expect_string("the placeholder")?),
            "when" => field.visible_if = Some(when_clause(&mut c)?),
            _ => return err(col, format!("\"{opt}\" is not an option. Use label, info, placeholder or when.")),
        }
    }
    if !c.done() {
        return err(c.col(), "Unexpected text here. Separate options with commas.");
    }
    Ok(field)
}

fn when_clause(c: &mut Cursor) -> R<VisibleIf> {
    let (other, _) = c.expect_word("the name of another setting after \"when\"")?;
    let (verb, verb_col) = c.expect_word("is, not or set")?;
    if verb == "set" {
        return Ok(VisibleIf::Set(other));
    }
    if verb != "is" && verb != "not" {
        return err(verb_col, format!("\"{verb}\" is not understood. Write \"when {other} is value\", \"not value\" or \"set\"."));
    }
    let (value, _, _) = c.value(&format!("a value after \"{verb}\""))?;
    Ok(if verb == "is" { VisibleIf::Is(other, value) } else { VisibleIf::Not(other, value) })
}

/// `max N`, `min N`, `label "…"`, comma separated.
fn block_options(c: &mut Cursor, allowed: &[&str]) -> R<IndexMap<String, SettingValue>> {
    let mut out = IndexMap::new();
    while !c.done() {
        let (opt, col) = c.expect_word(&allowed.join(" or "))?;
        if !allowed.contains(&opt.as_str()) {
            return err(col, format!("\"{opt}\" is not understood here. Use {}.", allowed.join(", ")));
        }
        if opt == "label" {
            out.insert("label".to_string(), SettingValue::Str(c.expect_string("the label")?));
        } else {
            let n = c.expect_number(&format!("a whole number after {opt}"))?;
            if n.fract() != 0.0 || n < 0.0 {
                return err(col, format!("{opt} needs a whole number, 0 or more."));
            }
            out.insert(opt.clone(), SettingValue::Num(n));
        }
        if c.is_punct(",") {
            c.next();
        } else if !c.done() {
            return err(c.col(), "Separate the options with commas.");
        }
    }
    Ok(out)
}

/// A top-level value: quoted text, or the rest of the line as it is.
fn plain_value(rest: &str, col: usize) -> R<String> {
    let t = js_trim(rest);
    if !t.starts_with('"') {
        return Ok(t.to_string());
    }
    let mut c = line_tokens(rest)?;
    let s = c.expect_string("text")?;
    if !c.done() {
        return err(col + c.col(), "Unexpected text after the closing quote.");
    }
    Ok(s)
}

#[derive(Clone, Copy, PartialEq)]
enum Scope {
    Top,
    Settings,
    Blocks,
    Presets,
}

fn block_line(text: &str, line: usize) -> R<BlockDef> {
    let mut c = line_tokens(text)?;
    let (name, col) = c.expect_word("a block kind, like question:")?;
    if !is_name(&name) {
        return err(col, format!("\"{name}\" cannot be a block kind. Use letters, numbers and _."));
    }
    c.expect_punct(":", "after the block kind")?;
    let opts = block_options(&mut c, &["max", "min", "label"])?;
    let num = |k: &str| match opts.get(k) {
        Some(SettingValue::Num(n)) => Some(*n),
        _ => None,
    };
    Ok(BlockDef {
        label: match opts.get("label") {
            Some(SettingValue::Str(s)) => s.clone(),
            _ => auto_label(&name),
        },
        kind: name,
        max: num("max"),
        min: num("min"),
        settings: Vec::new(),
        line,
    })
}

/// `- Name` or `- Name: kind, kind`; quote the name if it holds a ":".
fn preset_line(text: &str, line: usize) -> R<Preset> {
    let Some(rest) = text.strip_prefix("- ") else { return err(0, "Each preset starts with \"- \", like: - FAQ: question, question") };
    let name: String;
    let mut after = "";
    let mut after_col = 2;
    if rest.trim_start_matches(js_ws).starts_with('"') {
        let mut c = line_tokens(rest)?;
        name = c.expect_string("the preset name")?;
        if let Some(t) = c.peek().cloned() {
            if t.tok != Tok::Punct(":") {
                return err(2 + t.col, "After the preset name write \":\" and the blocks it starts with.");
            }
            after = &rest[t.end_byte..];
            after_col = 2 + t.end;
        }
    } else {
        match rest.find(':') {
            None => name = js_trim(rest).to_string(),
            Some(colon) => {
                name = js_trim(&rest[..colon]).to_string();
                after = &rest[colon + 1..];
                after_col = 2 + u16len(&rest[..colon]) + 1;
            }
        }
    }
    if name.is_empty() {
        return err(2, "The preset needs a name after \"- \".");
    }
    let mut blocks = Vec::new();
    if !js_trim(after).is_empty() {
        let mut c = line_tokens(after)?;
        while !c.done() {
            match c.expect_word("a block kind") {
                Ok((w, _)) => blocks.push(w),
                Err(e) => return err(after_col + e.col, e.message),
            }
            if c.is_punct(",") {
                c.next();
            } else if !c.done() {
                return err(after_col + c.col(), "Separate the block kinds with commas.");
            }
        }
    }
    Ok(Preset { name, blocks, settings: IndexMap::new(), line })
}

/// A preset's `name = value` line.
fn preset_setting(text: &str, preset: &mut Preset) -> R<()> {
    let mut c = line_tokens(text)?;
    let (name, _) = c.expect_word("a setting name, like heading = \"Summer sale\"")?;
    c.expect_punct("=", &format!("after \"{name}\""))?;
    let (value, _, _) = c.value("a value")?;
    if !c.done() {
        return err(c.col(), "Unexpected text after the value.");
    }
    preset.settings.insert(name, value);
    Ok(())
}

/// `^([A-Za-z_][A-Za-z0-9_]*)\s*:(.*)$` on a top-level line: (key, rest).
fn top_key(body: &str) -> Option<(&str, &str)> {
    let b = body.as_bytes();
    if !b.first().is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_') {
        return None;
    }
    let mut i = 1;
    while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_') {
        i += 1;
    }
    let key = &body[..i];
    let after = body[i..].trim_start_matches(js_ws);
    let rest = after.strip_prefix(':')?;
    // `.` does not match line terminators.
    if rest.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
        return None;
    }
    Some((key, rest))
}

/// Parses front matter text (the lines between the two `---`). `first_line` is the file line the
/// text starts on. Never fails: every problem is in `errors`.
pub fn parse_front_matter(text: &str, first_line: usize) -> ParseResult {
    let mut schema = SectionSchema::default();
    let mut errors: Vec<FormatError> = Vec::new();
    let mut seen_top: Vec<String> = Vec::new();
    let mut scope = Scope::Top;
    let mut block: Option<usize> = None;
    let mut preset: Option<usize> = None;

    for (index, raw) in split_lines(text).into_iter().enumerate() {
        let line = first_line + index;
        let lead_len = raw.len() - raw.trim_start_matches([' ', '\t']).len();
        let lead = &raw[..lead_len];
        let body = js_trim_end(strip_comment(&raw[lead_len..]));
        if body.is_empty() {
            continue;
        }
        let mut fail = |col: usize, message: String| errors.push(FormatError { line, column: col + 1, message });
        if let Some(tab) = lead.find('\t') {
            fail(tab, "Indent with spaces, not tabs.".into());
            continue;
        }
        let indent = lead.len();
        if indent % 2 != 0 {
            fail(indent, "Indent with 2 spaces per level.".into());
            continue;
        }
        let shifted = |e: LineError| LineError { col: e.col + indent, message: e.message };
        let outcome: R<()> = (|| {
            if indent == 0 {
                block = None;
                preset = None;
                scope = Scope::Top;
                let Some((key, rest)) = top_key(body) else { return err(0, "Expected \"key: value\" here, like name: Hero.") };
                let rest_col = u16len(body) - u16len(rest);
                if !TOP_KEYS.contains(&key) {
                    return err(0, format!("\"{key}\" is not a key here. Use one of: {}.", TOP_KEYS.join(", ")));
                }
                if seen_top.iter().any(|k| k == key) {
                    return err(0, format!("\"{key}\" is listed twice."));
                }
                seen_top.push(key.to_string());
                match key {
                    "name" | "description" => {
                        let v = plain_value(rest, rest_col)?;
                        if v.is_empty() {
                            return err(rest_col, format!("Write the section's {key} after \"{key}:\"."));
                        }
                        if key == "name" {
                            schema.name = v;
                        } else {
                            schema.description = Some(v);
                        }
                    }
                    "limit" => {
                        let n = str_to_number(js_trim(rest));
                        if n.fract() != 0.0 || n < 1.0 || !n.is_finite() {
                            return err(rest_col, "limit needs a whole number, 1 or more.");
                        }
                        schema.limit = Some(n);
                    }
                    _ => {
                        scope = match key {
                            "settings" => Scope::Settings,
                            "blocks" => Scope::Blocks,
                            _ => Scope::Presets,
                        };
                        if key == "blocks" {
                            let opts = block_options(&mut line_tokens(rest)?, &["max"])?;
                            if let Some(SettingValue::Num(n)) = opts.get("max") {
                                schema.max_blocks = Some(*n);
                            }
                        } else if !js_trim(rest).is_empty() {
                            return err(
                                rest_col,
                                format!("Nothing goes after \"{key}:\" on the same line. Put each item on its own line below, 2 spaces in."),
                            );
                        }
                    }
                }
                return Ok(());
            }
            if indent == 2 {
                match scope {
                    Scope::Settings => schema.settings.push(setting_line(body, line).map_err(shifted)?),
                    Scope::Blocks => {
                        let b = block_line(body, line).map_err(shifted)?;
                        schema.blocks.push(b);
                        block = Some(schema.blocks.len() - 1);
                    }
                    Scope::Presets => {
                        let p = preset_line(body, line).map_err(shifted)?;
                        schema.presets.push(p);
                        preset = Some(schema.presets.len() - 1);
                    }
                    Scope::Top => return err(indent, "This line is indented, but it is not under settings:, blocks: or presets:."),
                }
                return Ok(());
            }
            if indent == 4 {
                if let (Scope::Blocks, Some(b)) = (scope, block) {
                    let f = setting_line(body, line).map_err(shifted)?;
                    schema.blocks[b].settings.push(f);
                } else if let (Scope::Presets, Some(p)) = (scope, preset) {
                    preset_setting(body, &mut schema.presets[p]).map_err(shifted)?;
                } else {
                    return err(indent, "This line is indented too far. Use 2 spaces for each level.");
                }
                return Ok(());
            }
            err(indent, "This line is indented too far. Use 2 spaces for each level.")
        })();
        if let Err(e) = outcome {
            fail(e.col, e.message);
        }
    }
    if schema.name.is_empty() {
        errors.push(FormatError { line: first_line, column: 1, message: "Every section needs a name. Add a line like: name: Hero".into() });
    }
    check_schema(&schema, &mut errors);
    errors.sort_by(|a, b| a.line.cmp(&b.line).then(a.column.cmp(&b.column)));
    ParseResult { schema, errors }
}

/// `text.split(/\r?\n/)`.
pub fn split_lines(text: &str) -> Vec<&str> {
    text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect()
}

fn check_fields(fields: &[SettingField], where_: &str, errors: &mut Vec<FormatError>) {
    let mut seen: Vec<&str> = Vec::new();
    for f in fields {
        if seen.contains(&f.key.as_str()) {
            errors.push(FormatError { line: f.line, column: 1, message: format!("\"{}\" is listed twice{where_}. Each setting needs its own name.", f.key) });
        }
        seen.push(&f.key);
    }
    for f in fields {
        if let Some(v) = &f.visible_if {
            if !seen.contains(&v.field()) {
                errors.push(FormatError {
                    line: f.line,
                    column: 1,
                    message: format!("\"when {0}\": there is no setting called \"{0}\"{where_}.", v.field()),
                });
            }
        }
    }
}

/// Checks that need the whole schema: duplicates, `when` names, presets.
fn check_schema(schema: &SectionSchema, errors: &mut Vec<FormatError>) {
    check_fields(&schema.settings, "", errors);
    let mut kinds: Vec<&str> = Vec::new();
    for b in &schema.blocks {
        if kinds.contains(&b.kind.as_str()) {
            errors.push(FormatError { line: b.line, column: 1, message: format!("The block kind \"{}\" is listed twice.", b.kind) });
        }
        kinds.push(&b.kind);
        if let (Some(min), Some(max)) = (b.min, b.max) {
            if min > max {
                errors.push(FormatError { line: b.line, column: 1, message: format!("\"{}\": min is bigger than max.", b.kind) });
            }
        }
        check_fields(&b.settings, &format!(" in the \"{}\" block", b.kind), errors);
    }
    for p in &schema.presets {
        for kind in &p.blocks {
            if !kinds.contains(&kind.as_str()) {
                errors.push(FormatError { line: p.line, column: 1, message: format!("Preset \"{}\": there is no block kind called \"{kind}\".", p.name) });
            }
        }
        if let Some(max) = schema.max_blocks {
            if p.blocks.len() as f64 > max {
                errors.push(FormatError {
                    line: p.line,
                    column: 1,
                    message: format!("Preset \"{}\" has {} blocks, more than max {}.", p.name, p.blocks.len(), num_to_string(max)),
                });
            }
        }
        for (key, value) in &p.settings {
            let problem = match schema.settings.iter().find(|s| &s.key == key) {
                Some(f) => value_problem(f, value),
                None => Some(format!("there is no setting called \"{key}\"")),
            };
            if let Some(problem) = problem {
                errors.push(FormatError { line: p.line, column: 1, message: format!("Preset \"{}\": {problem}", p.name) });
            }
        }
    }
}

/// The starting settings of a section or block: each field's default (`defaultsOf`).
#[allow(dead_code)] // for the editor and presets
pub fn defaults_of(fields: &[SettingField]) -> IndexMap<String, SettingValue> {
    fields.iter().filter_map(|f| f.default.clone().map(|d| (f.key.clone(), d))).collect()
}

//! Tokens: the top level (text, `{% tag %}`, `{{ output }}`, whitespace control) and the
//! expression tokenizer tags read their arguments with. A port of LiquidJS's `Tokenizer`
//! (character classes, literal and operator tries, quoting, ranges), so the same input splits
//! the same way.

use super::error::{Error, Result};
use super::expr::{Expr, ExprPart, Expression, FilterArg, FilterCall, FilteredValue, Op};
use super::value::{str_to_number, Literal, Value};
use std::sync::Arc;

pub type Src = Arc<Vec<char>>;

const WORD: u8 = 1;
const BLANK: u8 = 4;
const QUOTE: u8 = 8;
const NUMBER: u8 = 32;
const SIGN: u8 = 64;

/// LiquidJS's `TYPES` table for ASCII.
const TYPES: [u8; 128] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 4, 4, 4, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 2,
    8, 0, 0, 0, 0, 8, 0, 0, 0, 64, 0, 65, 0, 0, 33, 33, 33, 33, 33, 33, 33, 33, 33, 33, 0, 0, 2, 2, 2, 1,
    0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 1, 0, 1, 1,
    1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0,
];

fn char_type(c: char) -> u8 {
    let code = c as u32;
    if code < 128 {
        return TYPES[code as usize];
    }
    match code {
        160 | 5760 | 6158 | 8192..=8202 | 8232 | 8233 | 8239 | 8287 | 12288 => BLANK,
        8220 | 8221 => 128,
        _ => 0,
    }
}

pub fn is_word(c: Option<char>) -> bool {
    match c {
        None => false,
        Some(c) if (c as u32) >= 128 => char_type(c) == 0,
        Some(c) => char_type(c) & WORD != 0,
    }
}

fn is_blank(c: char) -> bool {
    char_type(c) & BLANK != 0
}

/// A `{% tag %}` (or a line of `{% liquid %}`).
#[derive(Clone)]
pub struct TagToken {
    pub src: Src,
    pub begin: usize,
    pub end: usize,
    pub content: (usize, usize),
    pub name: String,
    pub args_begin: usize,
    pub trim_left: bool,
    pub trim_right: bool,
}

impl TagToken {
    pub fn args(&self) -> String {
        self.src[self.args_begin..self.content.1].iter().collect()
    }
    pub fn text(&self) -> String {
        self.src[self.begin..self.end].iter().collect()
    }
    /// A tokenizer over the tag's arguments (LiquidJS `token.tokenizer`).
    pub fn tokenizer(&self) -> Tokenizer {
        Tokenizer::new(self.src.clone(), self.args_begin, self.content.1)
    }
}

#[derive(Clone)]
pub enum TopToken {
    Html { src: Src, begin: usize, end: usize, trim_l: usize, trim_r: usize },
    Tag(TagToken),
    Output { src: Src, begin: usize, end: usize, content: (usize, usize), trim_left: bool, trim_right: bool },
}

impl TopToken {
    pub fn text(&self) -> String {
        match self {
            TopToken::Html { src, begin, end, .. } | TopToken::Output { src, begin, end, .. } => {
                src[*begin..*end].iter().collect()
            }
            TopToken::Tag(t) => t.text(),
        }
    }
    fn trims(&self) -> (bool, bool) {
        match self {
            TopToken::Tag(t) => (t.trim_left, t.trim_right),
            TopToken::Output { trim_left, trim_right, .. } => (*trim_left, *trim_right),
            TopToken::Html { .. } => (false, false),
        }
    }
}

/// The content range inside delimiters, with `-` trim markers and blanks taken off.
fn delimited(src: &[char], cb: usize, ce: usize) -> ((usize, usize), bool, bool) {
    let tl = cb < src.len() && src[cb] == '-';
    let tr = ce > 0 && ce - 1 < src.len() && src[ce - 1] == '-' && ce > cb;
    let mut l = if tl { cb + 1 } else { cb };
    let mut r = if tr { ce - 1 } else { ce };
    while l < r && is_blank(src[l]) {
        l += 1;
    }
    while r > l && is_blank(src[r - 1]) {
        r -= 1;
    }
    ((l, r), tl, tr)
}

pub struct Tokenizer {
    pub src: Src,
    pub p: usize,
    pub n: usize,
    raw_begin_at: Option<usize>,
}

const LITERALS: [(&str, Literal); 6] = [
    ("true", Literal::Nil),
    ("false", Literal::Nil),
    ("nil", Literal::Nil),
    ("null", Literal::Nil),
    ("empty", Literal::Empty),
    ("blank", Literal::Blank),
];

const OPERATORS: [(&str, Op); 10] = [
    ("==", Op::Eq),
    ("!=", Op::Ne),
    (">", Op::Gt),
    ("<", Op::Lt),
    (">=", Op::Ge),
    ("<=", Op::Le),
    ("contains", Op::Contains),
    ("not", Op::Not),
    ("and", Op::And),
    ("or", Op::Or),
];

impl Tokenizer {
    pub fn new(src: Src, p: usize, n: usize) -> Self {
        Tokenizer { src, p, n, raw_begin_at: None }
    }
    pub fn from_str(s: &str) -> Self {
        let src: Src = Arc::new(s.chars().collect());
        let n = src.len();
        Tokenizer::new(src, 0, n)
    }

    pub fn peek(&self, k: usize) -> Option<char> {
        if self.p + k >= self.n {
            None
        } else {
            Some(self.src[self.p + k])
        }
    }
    fn peek_type(&self, k: usize) -> u8 {
        self.peek(k).map_or(0, char_type)
    }
    pub fn end(&self) -> bool {
        self.p >= self.n
    }
    pub fn skip_blank(&mut self) {
        while self.peek_type(0) & BLANK != 0 {
            self.p += 1;
        }
    }
    pub fn advance(&mut self) {
        self.p += 1;
    }
    pub fn read(&mut self) -> Option<char> {
        let c = self.src.get(self.p).copied();
        self.p += 1;
        c
    }
    pub fn remaining(&self) -> String {
        self.src[self.p.min(self.n)..self.n].iter().collect()
    }
    fn text(&self, a: usize, b: usize) -> String {
        self.src[a..b.min(self.src.len())].iter().collect()
    }
    fn snapshot(&self, begin: usize) -> String {
        let s: String = self.text(begin.min(self.n), self.n);
        let s = if s.chars().count() > 32 { format!("{}...", s.chars().take(29).collect::<String>()) } else { s };
        format!("{s:?}")
    }
    pub fn error(&self, msg: impl Into<String>) -> Error {
        Error::tokenize(msg)
    }
    fn matches_at(&self, at: usize, word: &str) -> bool {
        word.chars().enumerate().all(|(i, c)| self.src.get(at + i) == Some(&c))
    }
    fn rmatch(&self, pattern: &str) -> bool {
        // Called once per character while reading a tag: no temporary list of the pattern.
        if self.p < pattern.chars().count() {
            return false;
        }
        pattern.chars().rev().enumerate().all(|(i, c)| self.src.get(self.p - 1 - i) == Some(&c))
    }

    /// Longest entry of `table` that starts at `p`, honouring the word boundary after a word.
    fn match_table<T: Copy>(&self, table: &[(&str, T)]) -> Option<(usize, T)> {
        let mut best: Option<(usize, T)> = None;
        for (name, data) in table {
            let len = name.chars().count();
            if self.p + len > self.n || !self.matches_at(self.p, name) {
                continue;
            }
            if best.map_or(true, |(l, _)| len > l) {
                best = Some((len, *data));
            }
        }
        let (len, data) = best?;
        // LiquidJS's trie stores the longest *prefix path* match; with these tables the
        // longest full match is the same thing.
        let last = table.iter().find(|(n, _)| n.chars().count() == len && self.matches_at(self.p, n))?.0;
        if is_word(last.chars().last()) && is_word(self.peek(len)) {
            return None;
        }
        Some((self.p + len, data))
    }

    // ---- top level -------------------------------------------------------------------------

    pub fn read_top_level_tokens(&mut self) -> Result<Vec<TopToken>> {
        let mut tokens = Vec::new();
        while self.p < self.n {
            tokens.push(self.read_top_level_token()?);
        }
        white_space_ctrl(&mut tokens);
        Ok(tokens)
    }

    fn read_top_level_token(&mut self) -> Result<TopToken> {
        if self.raw_begin_at.is_some() {
            return self.read_endraw_or_raw_content();
        }
        if self.matches_at(self.p, "{%") {
            return self.read_tag_token();
        }
        if self.matches_at(self.p, "{{") {
            return self.read_output_token();
        }
        Ok(self.read_html_token(&["{%", "{{"]))
    }

    fn read_html_token(&mut self, stops: &[&str]) -> TopToken {
        let begin = self.p;
        while self.p < self.n {
            // Every stop starts with its first character: test that before the whole words.
            let c = self.src[self.p];
            if stops.iter().any(|s| s.starts_with(c) && self.matches_at(self.p, s)) {
                break;
            }
            self.p += 1;
        }
        TopToken::Html { src: self.src.clone(), begin, end: self.p, trim_l: 0, trim_r: 0 }
    }

    fn read_to_delimiter(&mut self, delimiter: &str, respect_quoted: bool) -> Option<usize> {
        self.skip_blank();
        while self.p < self.n {
            if respect_quoted && self.peek_type(0) & QUOTE != 0 {
                self.read_quoted();
                continue;
            }
            self.p += 1;
            if self.rmatch(delimiter) {
                return Some(self.p);
            }
        }
        None
    }

    pub fn make_tag_token(src: &Src, begin: usize, end: usize, cb: usize, ce: usize) -> Result<TagToken> {
        let (content, tl, tr) = delimited(src, cb, ce);
        let mut tk = Tokenizer::new(src.clone(), content.0, content.1);
        let name = tk.read_tag_name();
        if name.is_empty() {
            return Err(Error::tokenize("illegal tag syntax, tag name expected"));
        }
        tk.skip_blank();
        Ok(TagToken {
            src: src.clone(),
            begin,
            end,
            content,
            name,
            args_begin: tk.p,
            trim_left: tl,
            trim_right: tr,
        })
    }

    fn read_tag_token(&mut self) -> Result<TopToken> {
        let begin = self.p;
        if self.read_to_delimiter("%}", false).is_none() {
            return Err(self.error(format!("tag {} not closed", self.snapshot(begin))));
        }
        let token = Tokenizer::make_tag_token(&self.src, begin, self.p, begin + 2, self.p - 2)?;
        if token.name == "raw" {
            self.raw_begin_at = Some(begin);
        }
        Ok(TopToken::Tag(token))
    }

    fn read_output_token(&mut self) -> Result<TopToken> {
        let begin = self.p;
        if self.read_to_delimiter("}}", true).is_none() {
            return Err(self.error(format!("output {} not closed", self.snapshot(begin))));
        }
        let (content, tl, tr) = delimited(&self.src, begin + 2, self.p - 2);
        Ok(TopToken::Output { src: self.src.clone(), begin, end: self.p, content, trim_left: tl, trim_right: tr })
    }

    fn read_to(&mut self, end: &str) -> Option<usize> {
        while self.p < self.n {
            self.p += 1;
            if self.rmatch(end) {
                return Some(self.p);
            }
        }
        None
    }

    fn read_endraw_or_raw_content(&mut self) -> Result<TopToken> {
        let begin = self.p;
        let mut left_pos = self.read_to("{%").map_or(self.p as isize - 2, |p| p as isize - 2);
        while self.p < self.n {
            if self.read_identifier() != "endraw" {
                left_pos = self.read_to("{%").map_or(self.p as isize - 2, |p| p as isize - 2);
                continue;
            }
            while self.p <= self.n {
                if self.rmatch("%}") {
                    let end = self.p;
                    if begin as isize == left_pos {
                        self.raw_begin_at = None;
                        return Ok(TopToken::Tag(Tokenizer::make_tag_token(&self.src, begin, end, begin + 2, end - 2)?));
                    } else {
                        let lp = left_pos.max(0) as usize;
                        self.p = lp;
                        return Ok(TopToken::Html { src: self.src.clone(), begin, end: lp, trim_l: 0, trim_r: 0 });
                    }
                }
                if self.rmatch("{%") {
                    break;
                }
                self.p += 1;
            }
        }
        Err(self.error(format!("raw {} not closed", self.snapshot(self.raw_begin_at.unwrap_or(begin)))))
    }

    /// The lines of `{% liquid %}`, each a tag.
    pub fn read_liquid_tag_tokens(&mut self) -> Result<Vec<TopToken>> {
        let mut tokens = Vec::new();
        while self.p < self.n {
            self.skip_blank();
            if self.end() {
                break;
            }
            let begin = self.p;
            self.read_to_delimiter("\n", false);
            let end = self.p.min(self.n);
            tokens.push(TopToken::Tag(Tokenizer::make_tag_token(&self.src, begin, end, begin, end)?));
        }
        Ok(tokens)
    }

    // ---- expressions -----------------------------------------------------------------------

    pub fn read_tag_name(&mut self) -> String {
        self.skip_blank();
        if self.peek(0) == Some('#') {
            self.p += 1;
            return "#".into();
        }
        self.read_identifier()
    }

    pub fn read_identifier(&mut self) -> String {
        self.skip_blank();
        let begin = self.p;
        while !self.end() && is_word(self.peek(0)) {
            self.p += 1;
        }
        self.text(begin, self.p)
    }

    /// Reads a quoted string token; returns its decoded content.
    pub fn read_quoted(&mut self) -> Option<String> {
        self.skip_blank();
        let begin = self.p;
        if self.peek_type(0) & QUOTE == 0 {
            return None;
        }
        self.p += 1;
        let mut escaped = false;
        while self.p < self.n {
            self.p += 1;
            if self.src[self.p - 1] == self.src[begin] && !escaped {
                break;
            }
            if escaped {
                escaped = false;
            } else if self.src[self.p - 1] == '\\' {
                escaped = true;
            }
        }
        Some(parse_string_literal(&self.src[begin..self.p]))
    }

    fn read_number(&mut self) -> Option<f64> {
        self.skip_blank();
        let mut decimal = false;
        let mut digit = false;
        let mut k = 0;
        if self.peek_type(0) & SIGN != 0 {
            k += 1;
        }
        while self.p + k <= self.n {
            if self.peek_type(k) & NUMBER != 0 {
                digit = true;
                k += 1;
            } else if self.peek(k) == Some('.') && self.peek(k + 1) != Some('.') {
                if decimal || !digit {
                    return None;
                }
                decimal = true;
                k += 1;
            } else {
                break;
            }
        }
        if digit && !is_word(self.peek(k)) {
            let text = self.text(self.p, self.p + k);
            self.p += k;
            return Some(str_to_number(&text));
        }
        None
    }

    fn read_literal(&mut self) -> Option<Value> {
        self.skip_blank();
        let (end, _) = self.match_table(&LITERALS)?;
        let text = self.text(self.p, end);
        self.p = end;
        Some(match text.as_str() {
            "true" => Value::Bool(true),
            "false" => Value::Bool(false),
            "empty" => Value::Lit(Literal::Empty),
            "blank" => Value::Lit(Literal::Blank),
            _ => Value::Lit(Literal::Nil),
        })
    }

    pub fn read_operator(&mut self) -> Option<Op> {
        self.skip_blank();
        let (end, op) = self.match_table(&OPERATORS)?;
        self.p = end;
        Some(op)
    }

    /// A value: literal, quoted, number, range, or a variable path. Keeps its source text.
    pub fn read_value(&mut self) -> Result<Option<Expr>> {
        self.skip_blank();
        let begin = self.p;
        let mut variable: Option<Expr> = None;
        if let Some(v) = self.read_literal() {
            variable = Some(Expr::lit(v));
        } else if let Some(s) = self.read_quoted() {
            variable = Some(Expr::lit(Value::from(s)));
        } else if let Some(n) = self.read_number() {
            variable = Some(Expr::lit(Value::Num(n)));
        }
        if variable.is_none() && self.peek(0) == Some('(') {
            variable = Some(self.read_range()?);
        }
        let props = self.read_properties(variable.is_none())?;
        let text = self.text(begin, self.p);
        Ok(match (variable, props.is_empty()) {
            (v, true) => v.map(|e| e.with_text(text)),
            (root, false) => Some(Expr::Path { root: root.map(Box::new), props, text: text.into() }),
        })
    }

    pub fn read_value_or_throw(&mut self) -> Result<Expr> {
        match self.read_value()? {
            Some(v) => Ok(v),
            None => Err(self.error(format!("unexpected token {}, value expected", self.snapshot(self.p)))),
        }
    }

    /// A bare property path (`where: 'a.b'`), LiquidJS `readScopeValue`.
    pub fn read_scope_value(&mut self) -> Result<Option<Expr>> {
        self.skip_blank();
        let begin = self.p;
        let props = self.read_properties(true)?;
        if props.is_empty() {
            return Ok(None);
        }
        Ok(Some(Expr::Path { root: None, props, text: self.text(begin, self.p).into() }))
    }

    fn read_properties(&mut self, is_begin: bool) -> Result<Vec<Expr>> {
        let mut props = Vec::new();
        loop {
            if self.peek(0) == Some('[') {
                self.p += 1;
                let prop = match self.read_value()? {
                    Some(v) => v,
                    None => Expr::lit(Value::from("")),
                };
                if self.read_to("]").is_none() {
                    return Err(self.error("[ not closed"));
                }
                props.push(prop);
                continue;
            }
            if is_begin && props.is_empty() {
                let id = self.read_identifier();
                if !id.is_empty() {
                    props.push(Expr::lit(Value::from(id)));
                    continue;
                }
            }
            if self.peek(0) == Some('.') && self.peek(1) != Some('.') {
                self.p += 1;
                let id = self.read_identifier();
                if id.is_empty() {
                    break;
                }
                props.push(Expr::lit(Value::from(id)));
                continue;
            }
            break;
        }
        Ok(props)
    }

    fn read_range(&mut self) -> Result<Expr> {
        self.skip_blank();
        self.p += 1; // (
        let lhs = self.read_value_or_throw()?;
        self.skip_blank();
        if self.peek(0) == Some('.') && self.peek(1) == Some('.') {
            self.p += 2;
            let rhs = self.read_value_or_throw()?;
            self.skip_blank();
            if self.read() != Some(')') {
                return Err(self.error("invalid range syntax"));
            }
            return Ok(Expr::Range(Box::new(lhs), Box::new(rhs)));
        }
        Err(self.error("invalid range syntax"))
    }

    pub fn read_expression(&mut self) -> Result<Expression> {
        let mut parts = Vec::new();
        while self.p < self.n {
            if let Some(op) = self.read_operator() {
                parts.push(ExprPart::Op(op));
                continue;
            }
            if let Some(v) = self.read_value()? {
                parts.push(ExprPart::Operand(v));
                continue;
            }
            break;
        }
        Ok(Expression::from_infix(parts))
    }

    pub fn read_filtered_value(&mut self) -> Result<FilteredValue> {
        let initial = self.read_expression()?;
        if !initial.valid() {
            return Err(self.error(format!("invalid value expression: {}", self.snapshot(self.p))));
        }
        let filters = self.read_filters()?;
        Ok(FilteredValue { initial, filters })
    }

    fn read_filters(&mut self) -> Result<Vec<FilterCall>> {
        let mut filters = Vec::new();
        while let Some(f) = self.read_filter()? {
            filters.push(f);
        }
        Ok(filters)
    }

    fn read_filter(&mut self) -> Result<Option<FilterCall>> {
        self.skip_blank();
        if self.end() || self.peek(0) == Some(')') {
            return Ok(None);
        }
        if self.read() != Some('|') {
            return Err(self.error("expected \"|\" before filter"));
        }
        let name = self.read_identifier();
        if name.is_empty() {
            if !self.end() {
                return Err(self.error("expected filter name"));
            }
            return Ok(None);
        }
        let mut args = Vec::new();
        self.skip_blank();
        if self.peek(0) == Some(':') {
            loop {
                self.p += 1;
                if let Some(arg) = self.read_filter_arg()? {
                    args.push(arg);
                }
                self.skip_blank();
                let c = self.peek(0);
                if !(self.end() || c == Some(',') || c == Some('|') || c == Some(')')) {
                    return Err(self.error(format!("unexpected character {}", self.snapshot(self.p))));
                }
                if self.peek(0) != Some(',') {
                    break;
                }
            }
        } else if self.peek(0) == Some('|') || self.peek(0) == Some(')') || self.end() {
        } else {
            return Err(self.error("expected \":\" after filter name"));
        }
        Ok(Some(FilterCall::new(name, args)))
    }

    fn read_filter_arg(&mut self) -> Result<Option<FilterArg>> {
        let Some(key) = self.read_value()? else { return Ok(None) };
        self.skip_blank();
        if self.peek(0) != Some(':') {
            return Ok(Some(FilterArg::Pos(key)));
        }
        self.p += 1;
        let value = self.read_value()?;
        Ok(Some(FilterArg::Named(key.text().into(), value)))
    }

    /// `key: value, key2: value2` tag arguments (LiquidJS `Hash`). A key with no value is `true`.
    pub fn read_hashes(&mut self) -> Result<Vec<(String, Option<Expr>)>> {
        let mut out = Vec::new();
        loop {
            self.skip_blank();
            if self.peek(0) == Some(',') {
                self.p += 1;
            }
            let name = self.read_identifier();
            if name.is_empty() {
                return Ok(out);
            }
            self.skip_blank();
            let mut value = None;
            if self.peek(0) == Some(':') {
                self.p += 1;
                value = self.read_value()?;
            }
            out.push((name, value));
        }
    }

    pub fn read_to_public(&mut self, end: &str) -> Option<usize> {
        self.read_to(end)
    }
}

/// Decodes a quoted literal (with its quotes) like LiquidJS's `parseStringLiteral`.
fn parse_string_literal(s: &[char]) -> String {
    let mut ret = String::new();
    let mut i = 1;
    let last = s.len().saturating_sub(1);
    let hex = |c: char| c.to_digit(16);
    while i < last {
        if s[i] != '\\' {
            ret.push(s[i]);
            i += 1;
            continue;
        }
        let next = s.get(i + 1).copied();
        match next {
            Some('b') => ret.push('\u{8}'),
            Some('f') => ret.push('\u{c}'),
            Some('n') => ret.push('\n'),
            Some('r') => ret.push('\r'),
            Some('t') => ret.push('\t'),
            Some('v') => ret.push('\u{b}'),
            Some('u') => {
                let mut val: u32 = 0;
                let mut j = i + 2;
                while j <= i + 5 && s.get(j).and_then(|c| hex(*c)).is_some() {
                    val = val * 16 + hex(s[j]).unwrap_or(0);
                    j += 1;
                }
                ret.push(char::from_u32(val).unwrap_or('\u{fffd}'));
                i = j;
                continue;
            }
            Some(c) if !('0'..='7').contains(&c) => ret.push(c),
            Some(_) => {
                let mut j = i + 1;
                let mut val: u32 = 0;
                while j <= i + 3 && s.get(j).map_or(false, |c| ('0'..='7').contains(c)) {
                    val = val * 8 + s[j].to_digit(8).unwrap_or(0);
                    j += 1;
                }
                ret.push(char::from_u32(val).unwrap_or('\u{fffd}'));
                i = j;
                continue;
            }
            None => {}
        }
        i += 2;
    }
    ret
}

/// `{%-` / `-%}` and `{{-` / `-}}`: trims the neighbouring text (greedy, LiquidJS default).
fn white_space_ctrl(tokens: &mut [TopToken]) {
    let mut in_raw = false;
    for i in 0..tokens.len() {
        if matches!(tokens[i], TopToken::Html { .. }) {
            continue;
        }
        let (tl, tr) = tokens[i].trims();
        if !in_raw && tl && i > 0 {
            trim_html_end(&mut tokens[i - 1]);
        }
        if let TopToken::Tag(t) = &tokens[i] {
            if t.name == "raw" {
                in_raw = true;
            } else if t.name == "endraw" {
                in_raw = false;
            }
        }
        if !in_raw && tr && i + 1 < tokens.len() {
            trim_html_start(&mut tokens[i + 1]);
        }
    }
}

fn trim_html_end(token: &mut TopToken) {
    if let TopToken::Html { src, begin, end, trim_l, trim_r } = token {
        while *end > *begin + *trim_r && {
            let idx = *end - 1 - *trim_r;
            idx >= *begin && is_blank(src[idx])
        } {
            *trim_r += 1;
        }
        let _ = trim_l;
    }
}

fn trim_html_start(token: &mut TopToken) {
    if let TopToken::Html { src, begin, end, trim_l, .. } = token {
        while *begin + *trim_l < *end && is_blank(src[*begin + *trim_l]) {
            *trim_l += 1;
        }
        if *begin + *trim_l < *end && src[*begin + *trim_l] == '\n' {
            *trim_l += 1;
        }
    }
}

/// The text of an HTML token after trimming.
pub fn html_content(token: &TopToken) -> String {
    match token {
        TopToken::Html { src, begin, end, trim_l, trim_r } => {
            let a = begin + trim_l;
            let b = end.saturating_sub(*trim_r);
            if a >= b {
                String::new()
            } else {
                src[a..b].iter().collect()
            }
        }
        _ => String::new(),
    }
}

//! A Liquid section or snippet body → the one-file layout's MiniJinja body.
//!
//! Each Liquid construct is written as its MiniJinja twin (mapping table in
//! `docs/theme-convert.md`). Anything that has no exact twin stops the file with a reason code;
//! the section then stays Liquid. The automatic check (`check.rs`) is what decides in the end:
//! this module only writes what it believes prints the same bytes.

use super::tree::{Branch, Node, Tag};
use super::ws::{self, Kind, Piece};
use crate::liquid::expr::{Expr, ExprPart, Expression, FilterArg, FilteredValue, Op};
use crate::liquid::lexer::{Src, TagToken, Tokenizer};
use crate::liquid::value::{num_to_string, Literal, Value as LValue};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// MiniJinja's own filters (they keep their Jinja meaning in the section engine, `jinja::env`).
const JINJA_FILTERS: [&str; 50] = [
    "abs", "attr", "batch", "bool", "capitalize", "chain", "count", "d", "default", "dictsort", "e", "escape", "first", "float", "format", "groupby",
    "indent", "int", "items", "join", "last", "length", "lines", "list", "lower", "map", "max", "min", "pprint", "reject", "rejectattr", "replace",
    "reverse", "round", "safe", "select", "selectattr", "slice", "sort", "split", "string", "sum", "title", "tojson", "trim", "unique", "upper",
    "urlencode", "zip", "wordcount",
];

/// Liquid filters the section engine prints as HTML (`jinja::env::SAFE_FILTERS`).
pub const SAFE_FILTERS: [&str; 30] = [
    "money", "money_with_currency", "money_without_currency", "money_without_trailing_zeros", "escape_once", "image_tag", "video_tag", "external_video_tag", "media_tag", "model_viewer_tag", "link_to", "link_to_type", "link_to_vendor",
    "link_to_tag", "link_to_add_tag", "link_to_remove_tag", "stylesheet_tag", "script_tag", "preload_tag", "placeholder_svg_tag",
    "payment_type_svg_tag", "inline_asset_content", "font_face", "metafield_tag", "time_tag", "highlight", "highlight_active_tag", "json",
    "payment_button", "default_pagination",
];

/// Filters whose output is text.
const STRING_FILTERS: [&str; 22] = [
    "append", "prepend", "upcase", "downcase", "capitalize", "strip", "lstrip", "rstrip", "strip_html", "strip_newlines", "escape", "replace",
    "remove", "remove_first", "replace_first", "truncate", "truncatewords", "url_encode", "handleize", "handle", "t", "json",
];

/// Filters whose output is a number: never holds `& < > " '`.
const NUMBER_FILTERS: [&str; 12] = ["plus", "minus", "times", "divided_by", "modulo", "ceil", "floor", "abs", "at_least", "at_most", "size", "round"];

const RESERVED: [&str; 24] = [
    "true", "false", "none", "True", "False", "None", "and", "or", "not", "in", "is", "if", "else", "loop", "self", "super", "caller", "varargs",
    "kwargs", "namespace", "range", "t", "script_nonce", "globals",
];

/// Block keys that are not settings (a block setting with one of these names cannot be `block.x`).
const BLOCK_KEYS: [&str; 8] = ["id", "type", "settings", "attrs", "shopify_attributes", "blocks", "static", "disabled"];

/// What a printed value may hold.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Class {
    /// Marked safe at run time: printed as is.
    Safe,
    /// Never holds a character escaping changes (numbers, ids, `true`).
    Inert,
    /// Any text: printed raw in Liquid, so `| safe` in MiniJinja.
    Plain,
}

fn worst(a: Class, b: Class) -> Class {
    match (a, b) {
        (Class::Inert, Class::Inert) => Class::Inert,
        (Class::Safe, Class::Safe) => Class::Safe,
        (Class::Safe, Class::Inert) | (Class::Inert, Class::Safe) => Class::Plain,
        _ => Class::Plain,
    }
}

fn inert_text(s: &str) -> bool {
    !s.contains(['&', '<', '>', '"', '\''])
}

pub fn ident_ok(s: &str) -> bool {
    let mut c = s.chars();
    matches!(c.next(), Some(ch) if ch.is_ascii_alphabetic() || ch == '_') && c.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

fn name_ok(s: &str) -> bool {
    ident_ok(s) && !RESERVED.contains(&s)
}

/// MiniJinja string literal.
pub fn quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// A setting the section file names directly.
#[derive(Clone, Debug)]
pub struct SettingInfo {
    pub kind: String,
    pub class: Class,
}

pub enum FileKind {
    Section,
    Part,
}

/// What the converter knows about the file it converts.
pub struct FileCx<'a> {
    pub kind: FileKind,
    /// Section settings by id (sections only).
    pub settings: HashMap<String, SettingInfo>,
    /// Every block setting id of the section (for reports; not needed to convert yet).
    #[allow(dead_code)]
    pub block_settings: HashSet<String>,
    /// Whether a Liquid filter exists (unknown filters keep the section Liquid).
    pub has_filter: &'a dyn Fn(&str) -> bool,
    /// The theme's words (`t`), to know when a translation needs no `| safe`.
    pub locale: &'a LValue,
    /// Snippet → names to pass as `undefined` on `render`: the snippet reads them, Liquid's
    /// `render` would not show it the caller's, MiniJinja's `include` would.
    pub hide: BTreeMap<String, BTreeSet<String>>,
}

/// One `{% render %}` / `{% include %}`.
#[derive(Clone, Debug)]
pub struct Include {
    pub name: String,
    pub params: BTreeSet<String>,
    /// Liquid `include` (shares the caller's variables) rather than `render`.
    pub shares: bool,
}

#[derive(Debug, Default)]
pub struct Converted {
    pub body: String,
    pub reasons: Vec<String>,
    pub includes: Vec<Include>,
    /// Root names read before anything in the file set them (globals or render params).
    pub free: BTreeSet<String>,
    /// Names the file sets (`set`, loop variables, captures).
    pub locals: BTreeSet<String>,
    /// Texts written as Liquid printed them (their layout changed).
    pub relaid: usize,
}

#[derive(Clone)]
struct Event {
    name: String,
    write: bool,
    /// A loop variable or the form object: gone after its block in both engines.
    binding: bool,
    scopes: Vec<usize>,
    /// The `if` / `case` branches it sits in, outermost first.
    branches: Vec<usize>,
    pos: usize,
}

struct Conv<'a> {
    cx: &'a FileCx<'a>,
    pieces: Vec<Piece>,
    reasons: BTreeSet<String>,
    includes: Vec<Include>,
    classes: HashMap<String, Class>,
    block_vars: HashSet<String>,
    block_lists: HashSet<String>,
    /// Loop variables over `blocks` itself (no Liquid filter between).
    direct_blocks: HashSet<String>,
    loops: usize,
    /// Scopes MiniJinja keeps `set` inside (loops, captures, form bodies), innermost last.
    scope_stack: Vec<usize>,
    loop_scopes: HashSet<usize>,
    branch_stack: Vec<usize>,
    next_scope: usize,
    events: Vec<Event>,
    liquid_indent: Option<String>,
    liquid_first: bool,
    locals: BTreeSet<String>,
    /// Names Liquid sets inside a loop (or capture/form) and reads outside it: kept on one
    /// `namespace()` object so they live as long as in Liquid (`{% set vars.name = ... %}`).
    shared: BTreeSet<String>,
    /// Settings Liquid copied into a variable of the same name (`assign x = section.settings.x`):
    /// the copy is left out and `x` reads the setting.
    aliases: HashSet<String>,
    ns: String,
    /// Names found to need `shared` (filled by `check_scopes`).
    escaping: BTreeSet<String>,
}

type R<T> = Result<T, ()>;

impl<'a> Conv<'a> {
    fn why(&mut self, r: impl Into<String>) {
        self.reasons.insert(r.into());
    }
    fn fail<T>(&mut self, r: impl Into<String>) -> R<T> {
        self.why(r);
        Err(())
    }

    fn read(&mut self, name: &str) {
        let pos = self.events.len();
        self.events.push(Event { name: name.to_string(), write: false, binding: false, scopes: self.scope_stack.clone(), branches: self.branch_stack.clone(), pos });
    }
    fn write(&mut self, name: &str) {
        let pos = self.events.len();
        self.locals.insert(name.to_string());
        self.events.push(Event { name: name.to_string(), write: true, binding: false, scopes: self.scope_stack.clone(), branches: self.branch_stack.clone(), pos });
    }

    fn push_tag(&mut self, kind: Kind, inner: String, tok: Option<&TagToken>) {
        if let Some(ind) = self.liquid_indent.clone() {
            if !self.liquid_first {
                let ind = tok.map(line_indent).unwrap_or(ind);
                self.pieces.push(ws::text(format!("\n{ind}"), ""));
            }
            self.liquid_first = false;
        }
        self.pieces.push(ws::tag(kind, inner));
    }

    fn push_text(&mut self, raw: &str, needed: &str) {
        if !needed.contains("{#") {
            self.pieces.push(ws::text(raw, needed));
            return;
        }
        // `{#` would start a MiniJinja comment: print it from a string instead.
        let at = raw.find(needed).unwrap_or(0);
        let (pre, post) = (&raw[..at], &raw[at + needed.len()..]);
        let parts: Vec<&str> = needed.split("{#").collect();
        for (i, part) in parts.iter().enumerate() {
            let r = format!("{}{}{}", if i == 0 { pre } else { "" }, part, if i + 1 == parts.len() { post } else { "" });
            self.pieces.push(ws::text(r, *part));
            if i + 1 < parts.len() {
                self.pieces.push(ws::tag(Kind::Var, "\"{#\""));
            }
        }
    }

    // ---- expressions ---------------------------------------------------------------------

    fn lit(&mut self, v: &LValue) -> R<(String, Class)> {
        Ok(match v {
            LValue::Bool(b) => (b.to_string(), Class::Inert),
            LValue::Null | LValue::Undefined | LValue::Lit(Literal::Nil) => ("none".into(), Class::Inert),
            LValue::Num(n) => (num_to_string(*n), Class::Inert),
            LValue::Str(s) => (quote(s), if inert_text(s) { Class::Inert } else { Class::Plain }),
            // `blank` / `empty` as a value (`assign x = blank`, `image: blank`): the empty text,
            // which is blank, empty and prints nothing. The check proves each file.
            LValue::Lit(_) => ("\"\"".into(), Class::Inert),
            _ => return self.fail("literal"),
        })
    }

    fn prop_key(e: &Expr) -> Option<String> {
        match e {
            Expr::Lit { value: LValue::Str(s), .. } => Some(s.to_string()),
            _ => None,
        }
    }

    /// A value (literal, path or range) as MiniJinja, with what it may print.
    fn expr(&mut self, e: &Expr) -> R<(String, Class)> {
        match e {
            Expr::Lit { value, .. } => self.lit(value),
            Expr::Range { lhs, rhs, .. } => {
                let (a, _) = self.expr(lhs)?;
                let (b, _) = self.expr(rhs)?;
                let end = match rhs.as_ref() {
                    Expr::Lit { value: LValue::Num(n), .. } => num_to_string(n + 1.0),
                    _ => format!("{b} + 1"),
                };
                Ok((format!("range({a}, {end})"), Class::Inert))
            }
            Expr::Path { root, props, .. } => self.path(root.as_deref(), props),
        }
    }

    fn path(&mut self, root: Option<&Expr>, props: &[Expr]) -> R<(String, Class)> {
        let (mut out, mut class, rest): (String, Class, &[Expr]) = match root {
            Some(r) => {
                let (s, _) = self.expr(r)?;
                (format!("({s})"), Class::Plain, props)
            }
            None => {
                let Some(name) = props.first().and_then(Self::prop_key) else { return self.fail("dynamic-variable-name") };
                let key = |i: usize| props.get(i).and_then(Self::prop_key);
                if name == "forloop" {
                    if self.loops == 0 {
                        return self.fail("forloop-outside-loop");
                    }
                    let mapped = match key(1).as_deref() {
                        Some("index") => "index",
                        Some("index0") => "index0",
                        Some("first") => "first",
                        Some("last") => "last",
                        Some("length") => "length",
                        Some("rindex") => "revindex",
                        Some("rindex0") => "revindex0",
                        Some(other) => return self.fail(format!("forloop.{other}")),
                        None => return self.fail("forloop-object"),
                    };
                    (format!("loop.{mapped}"), Class::Inert, &props[2..])
                } else if matches!(self.cx.kind, FileKind::Section) && name == "section" && key(1).as_deref() == Some("settings") && key(2).is_some() {
                    let k = key(2).unwrap_or_default();
                    match self.cx.settings.get(&k).cloned() {
                        Some(info) => {
                            if !name_ok(&k) {
                                return self.fail(format!("setting-name:{k}"));
                            }
                            if self.locals.contains(&k) || self.shared.contains(&k) {
                                // A variable of the same name hides the setting: say it in full.
                                self.read("section");
                                (format!("section.settings.{k}"), info.class, &props[3..])
                            } else {
                                (k.clone(), info.class, &props[3..])
                            }
                        }
                        None => {
                            self.read("section");
                            ("section.settings".into(), Class::Plain, &props[2..])
                        }
                    }
                } else if matches!(self.cx.kind, FileKind::Section) && name == "section" && key(1).as_deref() == Some("blocks") {
                    ("blocks".into(), Class::Plain, &props[2..])
                } else if matches!(self.cx.kind, FileKind::Section) && name == "section" && key(1).as_deref() == Some("id") {
                    ("section.id".into(), Class::Inert, &props[2..])
                } else if self.block_vars.contains(&name) && key(1).as_deref() == Some("settings") && key(2).is_some() {
                    let k = key(2).unwrap_or_default();
                    self.read(&name);
                    if BLOCK_KEYS.contains(&k.as_str()) || !ident_ok(&k) {
                        // `block.type` is the block's own type: a setting called `type` (or not a
                        // plain name) is read from the block's `settings` map.
                        (format!("{name}.settings[{}]", quote(&k)), Class::Plain, &props[3..])
                    } else {
                        (format!("{name}.{k}"), Class::Plain, &props[3..])
                    }
                } else if self.block_vars.contains(&name) && key(1).as_deref() == Some("shopify_attributes") {
                    self.read(&name);
                    // Straight from `blocks` it is marked safe; through a Liquid filter it is text.
                    let class = if self.direct_blocks.contains(&name) { Class::Safe } else { Class::Plain };
                    (format!("{name}.attrs"), class, &props[2..])
                } else if self.block_vars.contains(&name) && matches!(key(1).as_deref(), Some("id" | "type")) {
                    self.read(&name);
                    (format!("{name}.{}", key(1).unwrap_or_default()), Class::Inert, &props[2..])
                } else {
                    if !name_ok(&name) {
                        return self.fail(format!("variable-name:{name}"));
                    }
                    if matches!(self.cx.kind, FileKind::Section)
                        && self.cx.settings.contains_key(&name)
                        && !self.locals.contains(&name)
                        && !self.aliases.contains(&name)
                    {
                        return self.fail(format!("setting-shadows-global:{name}"));
                    }
                    self.read(&name);
                    let c = self.classes.get(&name).copied().unwrap_or(Class::Plain);
                    let shown = if self.shared.contains(&name) { format!("{}.{name}", self.ns) } else { name.clone() };
                    (shown, c, &props[1..])
                }
            }
        };
        for p in rest {
            class = Class::Plain;
            match p {
                Expr::Lit { value: LValue::Str(s), .. } => match s.as_ref() {
                    "size" => {
                        out = format!("({out} | size)");
                        class = Class::Inert;
                    }
                    "first" | "last" => out = format!("({out} | {s})"),
                    s if ident_ok(s) && !RESERVED.contains(&s) => out = format!("{out}.{s}"),
                    s => out = format!("{out}[{}]", quote(s)),
                },
                Expr::Lit { value: LValue::Num(n), .. } => out = format!("{out}[{}]", num_to_string(*n)),
                other => {
                    let (k, _) = self.expr(other)?;
                    out = format!("{out}[{k}]");
                }
            }
        }
        Ok((strip_parens(out), class))
    }

    /// A condition (`and`, `or`, comparisons, `contains`).
    fn expression(&mut self, x: &Expression) -> R<String> {
        enum T<'e> {
            Leaf(&'e Expr),
            Not(Box<T<'e>>),
            Bin(Op, Box<T<'e>>, Box<T<'e>>),
        }
        let mut stack: Vec<T> = Vec::new();
        for part in &x.postfix {
            match part {
                ExprPart::Operand(e) => stack.push(T::Leaf(e)),
                ExprPart::Op(Op::Not) => {
                    let Some(a) = stack.pop() else { return self.fail("expression") };
                    stack.push(T::Not(Box::new(a)));
                }
                ExprPart::Op(op) => {
                    let (Some(r), Some(l)) = (stack.pop(), stack.pop()) else { return self.fail("expression") };
                    stack.push(T::Bin(*op, Box::new(l), Box::new(r)));
                }
            }
        }
        if stack.len() != 1 {
            return self.fail("expression");
        }
        fn special(t: &T) -> Option<&'static str> {
            match t {
                T::Leaf(Expr::Lit { value: LValue::Lit(Literal::Blank), .. }) => Some("blank"),
                T::Leaf(Expr::Lit { value: LValue::Lit(Literal::Empty), .. }) => Some("empty"),
                T::Leaf(Expr::Lit { value: LValue::Lit(Literal::Nil) | LValue::Null, .. }) => Some("nil"),
                _ => None,
            }
        }
        fn go(c: &mut Conv, t: &T) -> R<(String, bool)> {
            // (text, is and/or)
            match t {
                T::Leaf(e) => Ok((c.expr(e)?.0, false)),
                T::Not(a) => {
                    let (s, low) = go(c, a)?;
                    Ok((if low { format!("not ({s})") } else { format!("not {s}") }, false))
                }
                T::Bin(op @ (Op::And | Op::Or), l, r) => {
                    let (ls, lw) = go(c, l)?;
                    let (rs, rw) = go(c, r)?;
                    let w = if *op == Op::And { "and" } else { "or" };
                    let lp = if lw { format!("({ls})") } else { ls };
                    let rp = if rw { format!("({rs})") } else { rs };
                    Ok((format!("{lp} {w} {rp}"), true))
                }
                T::Bin(op, l, r) => {
                    if matches!(op, Op::Eq | Op::Ne) {
                        let (val, sp) = match (special(l), special(r)) {
                            (_, Some(s)) => (l, s),
                            (Some(s), _) => (r, s),
                            _ => (l, ""),
                        };
                        if !sp.is_empty() {
                            let (v, _) = go(c, val)?;
                            let neg = if *op == Op::Ne { "not " } else { "" };
                            return Ok((format!("{v} is {neg}{sp}"), false));
                        }
                    }
                    let (ls, _) = go(c, l)?;
                    let (rs, _) = go(c, r)?;
                    Ok((
                        match op {
                            Op::Eq => format!("{ls} == {rs}"),
                            Op::Ne => format!("{ls} != {rs}"),
                            Op::Gt => format!("{ls} > {rs}"),
                            Op::Lt => format!("{ls} < {rs}"),
                            Op::Ge => format!("{ls} >= {rs}"),
                            Op::Le => format!("{ls} <= {rs}"),
                            Op::Contains => format!("{rs} in {ls}"),
                            _ => return c.fail("operator"),
                        },
                        false,
                    ))
                }
            }
        }
        let t = stack.pop().ok_or(())?;
        Ok(go(self, &t)?.0)
    }

    fn arg(&mut self, a: &FilterArg) -> R<(Option<String>, String)> {
        match a {
            FilterArg::Pos(e) => Ok((None, self.expr(e)?.0)),
            FilterArg::Named(k, Some(e)) => {
                if !ident_ok(k) {
                    return self.fail(format!("filter-argument-name:{k}"));
                }
                Ok((Some(k.to_string()), self.expr(e)?.0))
            }
            FilterArg::Named(_, None) => self.fail("filter-argument-without-value"),
        }
    }

    fn args(&mut self, args: &[FilterArg]) -> R<String> {
        self.args_for("", args)
    }

    /// Arguments; `filter` names the filter so named-argument order is only enforced where it
    /// shows in the output (filters that print tags and attributes).
    fn args_for(&mut self, filter: &str, args: &[FilterArg]) -> R<String> {
        let mut out = Vec::new();
        let mut named_seen = false;
        let mut named_keys = Vec::new();
        for a in args {
            let (k, v) = self.arg(a)?;
            match k {
                Some(k) => {
                    named_seen = true;
                    named_keys.push(k.clone());
                    out.push(format!("{k}={v}"));
                }
                None => {
                    if named_seen {
                        return self.fail("positional-after-named-argument");
                    }
                    out.push(v);
                }
            }
        }
        // Named arguments reach the Liquid filter in written order: the section engine builds
        // MiniJinja with `preserve_order` (attribute order shows in `image_tag` and the like).
        let _ = (filter, named_keys);
        Ok(out.join(", "))
    }

    /// A value with its filters. Returns (text, class, ended with `| escape`).
    fn filtered(&mut self, fv: &FilteredValue) -> R<(String, Class, bool)> {
        let (mut cur, mut class) = match fv.initial.postfix.as_slice() {
            [ExprPart::Operand(e)] => self.expr(e)?,
            _ => (format!("({})", self.expression(&fv.initial)?), Class::Inert),
        };
        let key_lit: Option<String> = match fv.initial.postfix.as_slice() {
            [ExprPart::Operand(Expr::Lit { value: LValue::Str(s), .. })] => Some(s.to_string()),
            _ => None,
        };
        // A number: Liquid's `default` keeps 0, MiniJinja's `or` would not.
        let mut numeric = match fv.initial.postfix.as_slice() {
            [ExprPart::Operand(Expr::Lit { value: LValue::Num(_), .. })] => true,
            _ => {
                self.cx.settings.get(&cur).is_some_and(|i| matches!(i.kind.as_str(), "range" | "number"))
                    || ["loop.index", "loop.index0", "loop.revindex", "loop.revindex0", "loop.length"].contains(&cur.as_str())
            }
        };
        let n = fv.filters.len();
        let mut escaped = false;
        for (i, f) in fv.filters.iter().enumerate() {
            let name: &str = &f.name;
            let last = i + 1 == n;
            if !(self.cx.has_filter)(name) {
                return self.fail(format!("unknown-filter:{name}"));
            }
            let was_numeric = numeric;
            numeric = NUMBER_FILTERS.contains(&name) || (name == "default" && was_numeric);
            match name {
                "escape" | "h" => {
                    if last && class != Class::Safe {
                        // The engine escapes what it prints: nothing to write.
                        escaped = true;
                    } else {
                        // Liquid's `escape` (also of HTML); later filters work on the escaped
                        // text and the result prints as it is.
                        cur = format!("{cur} | html_escape");
                        class = Class::Safe;
                    }
                }
                "default" => {
                    if f.args.iter().any(|a| matches!(a, FilterArg::Named(..))) || f.args.len() != 1 {
                        return self.fail("default-with-options");
                    }
                    let (d, dc) = match &f.args[0] {
                        FilterArg::Pos(e) => self.expr(e)?,
                        _ => return self.fail("default-with-options"),
                    };
                    // Liquid's `default` keeps 0; MiniJinja's `or` keeps only truthy values.
                    let texty = i > 0 && STRING_FILTERS.contains(&fv.filters[i - 1].name.as_ref())
                        || (i == 0 && self.cx.settings.get(&cur).is_some_and(|s| !matches!(s.kind.as_str(), "range" | "number")))
                        || (i == 0 && key_lit.is_some());
                    cur = if was_numeric {
                        format!("({d} if {cur} is nil else {cur})")
                    } else if texty {
                        format!("({cur} or {d})")
                    } else {
                        format!("({cur} if {cur} is number or {cur} else {d})")
                    };
                    class = worst(class, dc);
                }
                "t" => {
                    let a = self.args(&f.args)?;
                    let k = key_lit.clone().filter(|_| i == 0);
                    cur = match &k {
                        Some(k) => format!("t({}{})", quote(k), if a.is_empty() { String::new() } else { format!(", {a}") }),
                        None => format!("t({cur}{})", if a.is_empty() { String::new() } else { format!(", {a}") }),
                    };
                    class = match &k {
                        Some(k) if k.ends_with("_html") || k.ends_with(".html") => Class::Safe,
                        Some(k) if f.args.is_empty() && locale_text(self.cx.locale, k).is_some_and(|t| inert_text(&t)) => Class::Inert,
                        _ => Class::Plain,
                    };
                }
                "slice" => {
                    let lit = |a: &FilterArg| match a {
                        FilterArg::Pos(Expr::Lit { value: LValue::Num(n), .. }) => Some(*n),
                        _ => None,
                    };
                    let (start, len) = match f.args.as_slice() {
                        [FilterArg::Pos(a)] => (a, None),
                        [FilterArg::Pos(a), FilterArg::Pos(b)] => (a, Some(b)),
                        _ => return self.fail("slice-arguments"),
                    };
                    let len_lit = match len {
                        None => Some(1.0),
                        Some(b) => lit(&FilterArg::Pos(b.clone())),
                    };
                    let base = if cur.contains(' ') && !cur.starts_with('(') { format!("({cur})") } else { cur.clone() };
                    cur = match (lit(&FilterArg::Pos(start.clone())), len_lit) {
                        (Some(a), Some(l)) if a >= 0.0 => format!("{base}[{}:{}]", num_to_string(a), num_to_string(a + l)),
                        (Some(a), Some(l)) if a + l >= 0.0 => format!("{base}[{}:]", num_to_string(a)),
                        (Some(a), Some(l)) => format!("{base}[{}:{}]", num_to_string(a), num_to_string(a + l)),
                        (Some(_), None) | (None, _) => {
                            // Start from a variable: taken as 0 or more (the check catches the rest).
                            let (a, _) = self.expr(start)?;
                            let l = match len {
                                None => "1".to_string(),
                                Some(b) => self.expr(b)?.0,
                            };
                            format!("{base}[{a}:{a} + {l}]")
                        }
                    };
                    class = Class::Plain;
                }
                "map" => {
                    let [FilterArg::Pos(e)] = f.args.as_slice() else { return self.fail("map-arguments") };
                    let (k, _) = self.expr(e)?;
                    cur = format!("{cur} | map(attribute={k})");
                    class = Class::Plain;
                }
                "sort" => {
                    cur = match f.args.as_slice() {
                        [] => format!("{cur} | sort(case_sensitive=true)"),
                        [FilterArg::Pos(e)] => {
                            let (k, _) = self.expr(e)?;
                            format!("{cur} | sort(attribute={k}, case_sensitive=true)")
                        }
                        _ => return self.fail("sort-arguments"),
                    };
                    class = Class::Plain;
                }
                "join" => {
                    let a = self.args(&f.args)?;
                    cur = format!("{cur} | join({})", if a.is_empty() { "\" \"".to_string() } else { a });
                    class = Class::Plain;
                }
                _ if JINJA_FILTERS.contains(&name) => {
                    // Same meaning in both; `split` needs the engine's Liquid-style split (it drops
                    // trailing empty items, `"" | split` is empty), see the handoff note.
                    if !matches!(name, "abs" | "capitalize" | "first" | "last" | "replace" | "reverse" | "round" | "split") {
                        return self.fail(format!("filter-clash:{name}"));
                    }
                    let a = self.args(&f.args)?;
                    cur = if a.is_empty() { format!("{cur} | {name}") } else { format!("{cur} | {name}({a})") };
                    class = if NUMBER_FILTERS.contains(&name) { Class::Inert } else { Class::Plain };
                }
                _ => {
                    if !ident_ok(name) {
                        return self.fail(format!("filter-name:{name}"));
                    }
                    let a = self.args_for(name, &f.args)?;
                    cur = if a.is_empty() { format!("{cur} | {name}") } else { format!("{cur} | {name}({a})") };
                    class = if SAFE_FILTERS.contains(&name) {
                        Class::Safe
                    } else if NUMBER_FILTERS.contains(&name) {
                        Class::Inert
                    } else {
                        Class::Plain
                    };
                }
            }
        }
        Ok((cur, class, escaped))
    }

    fn output_inner(&mut self, fv: &FilteredValue) -> R<String> {
        let (s, class, escaped) = self.filtered(fv)?;
        Ok(if !escaped && class == Class::Plain { format!("{} | safe", paren_if_or(&s)) } else { s })
    }

    // ---- nodes -----------------------------------------------------------------------------

    fn nodes(&mut self, nodes: &[Node]) -> R<()> {
        for n in nodes {
            self.node(n)?;
        }
        Ok(())
    }

    fn node(&mut self, n: &Node) -> R<()> {
        match n {
            Node::Text { raw, needed } => {
                self.push_text(raw, needed);
                Ok(())
            }
            Node::Output { src, content, .. } => {
                let mut tk = Tokenizer::new(src.clone(), content.0, content.1);
                let fv = match tk.read_filtered_value() {
                    Ok(f) => f,
                    Err(_) => return self.fail("output-syntax"),
                };
                if !tk.end() {
                    tk.skip_blank();
                }
                let s = self.output_inner(&fv)?;
                self.push_tag(Kind::Var, s, None);
                Ok(())
            }
            Node::Tag(t) => self.tag(t),
        }
    }

    fn cond_of(&mut self, tok: &TagToken) -> R<String> {
        let mut tk = tok.tokenizer();
        match tk.read_expression() {
            Ok(x) if x.valid() => self.expression(&x),
            _ => self.fail(format!("{}-syntax", tok.name)),
        }
    }

    fn branch_nodes(&mut self, b: &Branch) -> R<()> {
        let id = self.next_scope;
        self.next_scope += 1;
        self.branch_stack.push(id);
        let r = self.nodes(&b.nodes);
        self.branch_stack.pop();
        r
    }

    fn scoped<T>(&mut self, f: impl FnOnce(&mut Self) -> R<T>) -> R<T> {
        let id = self.next_scope;
        self.next_scope += 1;
        self.scope_stack.push(id);
        let r = f(self);
        self.scope_stack.pop();
        r
    }

    fn tag(&mut self, t: &Tag) -> R<()> {
        let tok = &t.tok;
        let name = tok.name.as_str();
        match name {
            "if" | "unless" => {
                for (i, b) in t.branches.iter().enumerate() {
                    match &b.tok {
                        None => {
                            let c = self.cond_of(tok)?;
                            let c = if name == "unless" { negate(&c) } else { c };
                            self.push_tag(Kind::Block, format!("if {c}"), Some(tok));
                        }
                        Some(bt) if bt.name == "elsif" => {
                            let c = self.cond_of(bt)?;
                            self.push_tag(Kind::Block, format!("elif {c}"), Some(bt));
                        }
                        Some(bt) => {
                            let _ = i;
                            self.push_tag(Kind::Block, "else".into(), Some(bt));
                        }
                    }
                    self.branch_nodes(b)?;
                }
                self.push_tag(Kind::Block, "endif".into(), Some(tok));
                Ok(())
            }
            "case" => {
                let mut tk = tok.tokenizer();
                let Ok(Some(subject)) = tk.read_value() else { return self.fail("case-syntax") };
                let (subj, _) = self.expr(&subject)?;
                let mut opened = false;
                for b in &t.branches {
                    let Some(bt) = &b.tok else { continue };
                    if bt.name == "when" {
                        let mut wt = bt.tokenizer();
                        let mut alts = Vec::new();
                        loop {
                            match wt.read_value() {
                                Ok(Some(v)) => {
                                    let alt = match &v {
                                        Expr::Lit { value: LValue::Lit(Literal::Blank), .. } => format!("{subj} is blank"),
                                        Expr::Lit { value: LValue::Lit(Literal::Empty), .. } => format!("{subj} is empty"),
                                        Expr::Lit { value: LValue::Lit(Literal::Nil) | LValue::Null, .. } => format!("{subj} is nil"),
                                        _ => format!("{subj} == {}", self.expr(&v)?.0),
                                    };
                                    alts.push(alt);
                                }
                                _ => return self.fail("when-syntax"),
                            }
                            wt.skip_blank();
                            if wt.peek(0) == Some(',') {
                                wt.advance();
                                continue;
                            }
                            let save = wt.p;
                            if wt.read_identifier() == "or" {
                                continue;
                            }
                            wt.p = save;
                            break;
                        }
                        let kw = if opened { "elif" } else { "if" };
                        opened = true;
                        self.push_tag(Kind::Block, format!("{kw} {}", alts.join(" or ")), Some(bt));
                    } else {
                        if !opened {
                            return self.fail("case-else-only");
                        }
                        self.push_tag(Kind::Block, "else".into(), Some(bt));
                    }
                    self.branch_nodes(b)?;
                }
                if opened {
                    self.push_tag(Kind::Block, "endif".into(), Some(tok));
                }
                Ok(())
            }
            "for" => self.for_tag(t),
            "break" | "continue" => {
                if self.loops == 0 {
                    return self.fail(format!("{name}-outside-loop"));
                }
                self.push_tag(Kind::Block, name.into(), Some(tok));
                Ok(())
            }
            "assign" => {
                let mut tk = tok.tokenizer();
                let key = tk.read_identifier();
                tk.skip_blank();
                if key.is_empty() || tk.peek(0) != Some('=') {
                    return self.fail("assign-syntax");
                }
                tk.advance();
                let Ok(fv) = tk.read_filtered_value() else { return self.fail("assign-syntax") };
                if !name_ok(&key) {
                    return self.fail(format!("variable-name:{key}"));
                }
                let blank_lit = fv.filters.is_empty()
                    && matches!(fv.initial.postfix.as_slice(), [ExprPart::Operand(Expr::Lit { value: LValue::Lit(Literal::Blank | Literal::Empty), .. })]);
                let (val, class) = if blank_lit {
                    ("\"\"".to_string(), Class::Inert)
                } else {
                    let (s, c, esc) = self.filtered(&fv)?;
                    // Escaped now, printed as it is later (Liquid keeps the escaped text).
                    if esc {
                        (format!("{} | html_escape", paren_if_or(&s)), Class::Safe)
                    } else {
                        (s, c)
                    }
                };
                // Blocks taken from `section.blocks` stay blocks.
                let root = val.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).next().unwrap_or("");
                if root == "blocks" || self.block_lists.contains(root) {
                    let after = &val[root.len()..];
                    if after.starts_with(" | first") || after.starts_with(" | last") || after.starts_with('[') || val.starts_with("(blocks | first)") {
                        self.block_vars.insert(key.clone());
                    } else {
                        self.block_lists.insert(key.clone());
                    }
                } else if val.starts_with("(blocks | first)") || val.starts_with("(blocks | last)") {
                    self.block_vars.insert(key.clone());
                }
                // `assign heading = section.settings.heading`: the setting already has that name.
                if val == key && !self.shared.contains(&key) && !self.locals.contains(&key) {
                    if let Some(info) = self.cx.settings.get(&key) {
                        self.classes.insert(key.clone(), info.class);
                    }
                    self.aliases.insert(key);
                    return Ok(());
                }
                let prev = self.classes.get(&key).copied();
                self.classes.insert(key.clone(), prev.map_or(class, |p| worst(p, class)));
                self.write(&key);
                let target = if self.shared.contains(&key) { format!("{}.{key}", self.ns) } else { key.clone() };
                self.push_tag(Kind::Block, format!("set {target} = {val}"), Some(tok));
                Ok(())
            }
            "capture" => {
                let mut tk = tok.tokenizer();
                let key = tk.read_identifier();
                if !name_ok(&key) {
                    return self.fail(format!("variable-name:{key}"));
                }
                self.push_tag(Kind::Block, format!("set {key}"), Some(tok));
                self.scoped(|c| c.nodes(&t.branches[0].nodes))?;
                self.push_tag(Kind::Block, "endset".into(), Some(tok));
                if self.shared.contains(&key) {
                    self.push_tag(Kind::Block, format!("set {}.{key} = {key}", self.ns), Some(tok));
                }
                self.classes.insert(key.clone(), Class::Safe);
                self.write(&key);
                Ok(())
            }
            "echo" => {
                let mut tk = tok.tokenizer();
                let Ok(fv) = tk.read_filtered_value() else { return self.fail("echo-syntax") };
                let s = self.output_inner(&fv)?;
                self.push_tag(Kind::Var, s, Some(tok));
                Ok(())
            }
            "liquid" => {
                let saved = (self.liquid_indent.clone(), self.liquid_first);
                self.liquid_indent = Some(line_indent(tok));
                self.liquid_first = saved.0.is_none() || saved.1;
                let r = self.nodes(t.lines.as_deref().unwrap_or_default());
                self.liquid_first = if saved.0.is_some() { false } else { saved.1 };
                self.liquid_indent = saved.0;
                r
            }
            "comment" | "doc" => {
                let inner = t.inner.clone().unwrap_or_default();
                self.push_tag(Kind::Comment, comment_text(&inner), Some(tok));
                Ok(())
            }
            "#" => {
                let inner = tok.args();
                self.push_tag(Kind::Comment, comment_text(&inner), Some(tok));
                Ok(())
            }
            "raw" => {
                let inner = t.inner.clone().unwrap_or_default();
                self.pieces.push(Piece::Tag { kind: Kind::Block, inner: "raw".into(), l: ws::Mark::None, r: ws::Mark::None, raw_open: true, raw_close: false });
                self.pieces.push(ws::text(inner.clone(), inner));
                self.pieces.push(Piece::Tag { kind: Kind::Block, inner: "endraw".into(), l: ws::Mark::None, r: ws::Mark::None, raw_open: false, raw_close: true });
                Ok(())
            }
            "schema" => Ok(()),
            "layout" => Ok(()),
            "style" | "stylesheet" | "javascript" => {
                let (open, close) = match name {
                    "style" => ("<style data-shopify>", "</style>"),
                    "stylesheet" => ("<style>", "</style>"),
                    _ => ("<script>", "</script>"),
                };
                self.pieces.push(ws::text(open, open));
                self.nodes(&t.branches[0].nodes)?;
                self.pieces.push(ws::text(close, close));
                Ok(())
            }
            "render" | "include" => self.render_tag(t),
            "form" => self.form_tag(t),
            "paginate" => self.paginate_tag(t),
            "content_for" => self.content_for_tag(t),
            other => self.fail(format!("tag:{other}")),
        }
    }

    fn for_tag(&mut self, t: &Tag) -> R<()> {
        let tok = &t.tok;
        let mut tk = tok.tokenizer();
        let var = tk.read_identifier();
        let in_kw = tk.read_identifier();
        let Ok(Some(coll)) = tk.read_value() else { return self.fail("for-syntax") };
        if var.is_empty() || in_kw != "in" {
            return self.fail("for-syntax");
        }
        let Ok(hash) = tk.read_hashes() else { return self.fail("for-syntax") };
        if !name_ok(&var) {
            return self.fail(format!("variable-name:{var}"));
        }
        if self.shared.contains(&var) {
            return self.fail(format!("loop-variable-also-set:{var}"));
        }
        let (mut c, _) = self.expr(&coll)?;
        let is_blocks = c == "blocks" || self.block_lists.contains(&c);
        if c == "blocks" {
            self.direct_blocks.insert(var.clone());
        } else {
            self.direct_blocks.remove(&var);
        }
        let mut offset: Option<String> = None;
        let mut limit: Option<String> = None;
        let mut reversed = false;
        for (k, v) in &hash {
            match (k.as_str(), v) {
                ("reversed", None) => reversed = true,
                ("offset", Some(Expr::Path { props, root: None, .. })) if props.len() == 1 && Self::prop_key(&props[0]).as_deref() == Some("continue") => {
                    return self.fail("for-offset-continue")
                }
                ("offset", Some(e)) => offset = Some(self.expr(e)?.0),
                ("limit", Some(e)) => limit = Some(self.expr(e)?.0),
                _ => return self.fail(format!("for-option:{k}")),
            }
        }
        if !ident_ok(c.trim_start_matches('(').split(['.', '[', ' ', '(']).next().unwrap_or("")) && !c.starts_with("range(") {
            c = format!("({c})");
        }
        if c.contains(" | ") {
            c = format!("({c})");
        }
        match (&offset, &limit) {
            (Some(o), Some(l)) => c = format!("{c}[{o}:][:{l}]"),
            (Some(o), None) => c = format!("{c}[{o}:]"),
            (None, Some(l)) => c = format!("{c}[:{l}]"),
            _ => {}
        }
        if reversed {
            c = format!("{c} | reverse");
        }
        let was_block = self.block_vars.contains(&var);
        if is_blocks || var == "block" {
            self.block_vars.insert(var.clone());
        }
        self.push_tag(Kind::Block, format!("for {var} in {c}"), Some(tok));
        self.loops += 1;
        let r = self.scoped(|cv| {
            cv.write(&var);
            if let Some(e) = cv.events.last_mut() {
                e.binding = true;
            }
            if let Some(id) = cv.scope_stack.last() {
                cv.loop_scopes.insert(*id);
            }
            cv.nodes(&t.branches[0].nodes)
        });
        self.loops -= 1;
        r?;
        if let Some(b) = t.branches.get(1) {
            self.push_tag(Kind::Block, "else".into(), b.tok.as_ref());
            self.branch_nodes(b)?;
        }
        self.push_tag(Kind::Block, "endfor".into(), Some(tok));
        if !was_block && var != "block" {
            self.block_vars.remove(&var);
        }
        Ok(())
    }

    fn render_tag(&mut self, t: &Tag) -> R<()> {
        let tok = &t.tok;
        let mut tk = tok.tokenizer();
        let Ok(Some(name_e)) = tk.read_value() else { return self.fail("render-syntax") };
        let Expr::Lit { value: LValue::Str(snippet), .. } = &name_e else {
            // `{% render block %}`: an app block's slot (the Liquid render hook), nothing more.
            tk.skip_blank();
            if tok.name != "render" || tk.p < tk.n {
                return self.fail("render-dynamic-name");
            }
            let (v, _) = self.expr(&name_e)?;
            self.push_tag(Kind::Var, format!("shopify_app_block({v})"), Some(tok));
            return Ok(());
        };
        let snippet = snippet.to_string();
        tk.skip_blank();
        let save = tk.p;
        let kw = tk.read_identifier();
        let mut with: Option<(String, Expr, bool)> = None;
        if kw == "with" || kw == "for" {
            let Ok(Some(v)) = tk.read_value() else { return self.fail("render-syntax") };
            tk.skip_blank();
            let save2 = tk.p;
            let alias = if tk.read_identifier() == "as" { tk.read_identifier() } else {
                tk.p = save2;
                snippet.clone()
            };
            with = Some((alias, v, kw == "for"));
        } else {
            tk.p = save;
        }
        tk.skip_blank();
        if tk.peek(0) == Some(',') {
            tk.advance();
        }
        let Ok(hash) = tk.read_hashes() else { return self.fail("render-syntax") };
        let mut binds: Vec<String> = Vec::new();
        let mut params = BTreeSet::new();
        for (k, v) in &hash {
            if !name_ok(k) {
                return self.fail(format!("render-parameter-name:{k}"));
            }
            let val = match v {
                Some(e) => self.expr(e)?.0,
                None => "true".into(),
            };
            binds.push(format!("{k}={val}"));
            params.insert(k.clone());
        }
        if tok.name == "render" {
            for n in self.cx.hide.get(&snippet).into_iter().flatten() {
                if !params.contains(n) && with.as_ref().is_none_or(|w| &w.0 != n) {
                    // A page global the caller has a variable for: the snippet reads the page's.
                    binds.push(if n == "size" {
                        // Liquid reads the page globals' key count for a bare `size` here.
                        "size=shopify_globals_size()".to_string()
                    } else if super::convert::GLOBALS.contains(&n.as_str()) {
                        format!("{n}=globals.{n}")
                    } else {
                        format!("{n}=undefined")
                    });
                    params.insert(n.clone());
                }
            }
        }
        let mut for_loop: Option<(String, String)> = None;
        if let Some((alias, v, is_for)) = &with {
            if !name_ok(alias) {
                return self.fail(format!("render-parameter-name:{alias}"));
            }
            let (vs, _) = self.expr(v)?;
            params.insert(alias.clone());
            if *is_for {
                for_loop = Some((alias.clone(), vs));
            } else {
                binds.insert(0, format!("{alias}={vs}"));
            }
        }
        self.includes.push(Include { name: snippet.clone(), params, shares: tok.name == "include" });
        if let Some((alias, coll)) = &for_loop {
            self.push_tag(Kind::Block, format!("for {alias} in {coll}"), Some(tok));
        }
        if !binds.is_empty() {
            self.push_tag(Kind::Block, format!("with {}", binds.join(", ")), Some(tok));
        }
        self.push_tag(Kind::Block, format!("include {}", quote(&snippet)), Some(tok));
        if !binds.is_empty() {
            self.push_tag(Kind::Block, "endwith".into(), Some(tok));
        }
        if for_loop.is_some() {
            self.push_tag(Kind::Block, "endfor".into(), Some(tok));
        }
        Ok(())
    }

    fn form_tag(&mut self, t: &Tag) -> R<()> {
        let tok = &t.tok;
        let mut tk = tok.tokenizer();
        let Ok(Some(kind)) = tk.read_value() else { return self.fail("form-syntax") };
        tk.skip_blank();
        if tk.peek(0) == Some(',') {
            tk.advance();
        }
        tk.skip_blank();
        let save = tk.p;
        let ident = tk.read_identifier();
        tk.skip_blank();
        let mut object = None;
        if !(!ident.is_empty() && tk.peek(0) == Some(':')) {
            tk.p = save;
            object = tk.read_value().ok().flatten();
        } else {
            tk.p = save;
        }
        let Ok(hash) = tk.read_hashes() else { return self.fail("form-syntax") };
        let mut args = vec![self.expr(&kind)?.0];
        args.push(match &object {
            Some(o) => self.expr(o)?.0,
            None => "none".into(),
        });
        let mut keys = Vec::new();
        for (k, v) in &hash {
            if !ident_ok(k) {
                return self.fail(format!("form-attribute:{k}"));
            }
            keys.push(k.clone());
            let val = match v {
                Some(e) => self.expr(e)?.0,
                None => "true".into(),
            };
            args.push(format!("{k}={val}"));
        }
        let _ = keys;
        self.push_tag(Kind::Block, format!("call(form) shopify_form({})", args.join(", ")), Some(tok));
        self.scoped(|c| {
            c.write("form");
            if let Some(e) = c.events.last_mut() {
                e.binding = true;
            }
            c.nodes(&t.branches[0].nodes)
        })?;
        self.push_tag(Kind::Block, "endcall".into(), Some(tok));
        Ok(())
    }

    /// `{% content_for 'blocks' %}` / `{% content_for 'block', type: 'x', id: 'y' %}` →
    /// `{{ shopify_content_for("blocks", [["id", "y"], ...]) }}`: the Liquid tag runs on the page
    /// (theme blocks stay Liquid files). Sections only; the kind must be written out.
    fn content_for_tag(&mut self, t: &Tag) -> R<()> {
        let tok = &t.tok;
        if !matches!(self.cx.kind, FileKind::Section) {
            return self.fail("tag:content_for");
        }
        static CLOSEST: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
        let re = CLOSEST.get_or_init(|| regex::Regex::new(r"\bclosest\.(\w+)\s*:").expect("closest regex"));
        let args = re.replace_all(&tok.args(), "closest__$1:").into_owned();
        let mut tk = crate::liquid::lexer::Tokenizer::from_str(&args);
        let Ok(Some(Expr::Lit { value: LValue::Str(kind), .. })) = tk.read_value() else { return self.fail("content_for-syntax") };
        if &*kind != "blocks" && &*kind != "block" {
            return self.fail("content_for-syntax");
        }
        tk.skip_blank();
        if tk.peek(0) == Some(',') {
            tk.advance();
        }
        let Ok(hash) = tk.read_hashes() else { return self.fail("content_for-syntax") };
        let mut pairs = Vec::new();
        for (k, v) in &hash {
            if !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') || k.is_empty() {
                return self.fail("content_for-syntax");
            }
            let val = match v {
                Some(e) => self.expr(e)?.0,
                None => "none".into(),
            };
            pairs.push(format!("[{}, {val}]", quote(k)));
        }
        self.read("section");
        self.push_tag(Kind::Var, format!("shopify_content_for({}, [{}])", quote(&kind), pairs.join(", ")), Some(tok));
        Ok(())
    }

    /// `{% paginate list by 12 %}` → `{% with paginate = shopify_paginate(list, 12) %}`. A size
    /// that is not a plain number counts as 12, as in the Liquid engine.
    fn paginate_tag(&mut self, t: &Tag) -> R<()> {
        let tok = &t.tok;
        let args = tok.args();
        let (list_src, size) = match args.trim().split_once(" by ") {
            Some((l, s)) => (l.trim().to_string(), crate::liquid::tags::paginate::page_size(s.split_whitespace().next())),
            None => (args.trim().to_string(), 12.0),
        };
        let mut tk = crate::liquid::lexer::Tokenizer::from_str(&list_src);
        let Ok(Some(list)) = tk.read_value() else { return self.fail("paginate-syntax") };
        tk.skip_blank();
        if tk.p < tk.n {
            return self.fail("paginate-syntax");
        }
        let list = self.expr(&list)?.0;
        self.push_tag(Kind::Block, format!("with paginate = shopify_paginate({list}, {})", num_to_string(size)), Some(tok));
        self.scoped(|c| {
            c.write("paginate");
            if let Some(e) = c.events.last_mut() {
                e.binding = true;
            }
            c.nodes(&t.branches[0].nodes)
        })?;
        self.push_tag(Kind::Block, "endwith".into(), Some(tok));
        Ok(())
    }

    /// `set` inside a loop/capture/form stays inside it in MiniJinja; in Liquid it is seen
    /// everywhere after. A read whose value can come from such a `set` (no later write that always
    /// runs before the read), or a loop body that reads a name before setting it (the previous
    /// round's value in Liquid), keeps the file Liquid.
    fn check_scopes(&mut self) {
        fn prefix(a: &[usize], b: &[usize]) -> bool {
            a.len() <= b.len() && a.iter().zip(b).all(|(x, y)| x == y)
        }
        let dominates = |w: &Event, r: &Event| prefix(&w.scopes, &r.scopes) && prefix(&w.branches, &r.branches);
        let mut bad = BTreeSet::new();
        for r in self.events.iter().filter(|e| !e.write) {
            let writes: Vec<&Event> = self.events.iter().filter(|e| e.write && e.name == r.name).collect();
            for w in writes.iter().filter(|w| w.pos < r.pos && !w.binding) {
                if w.scopes.iter().all(|s| r.scopes.contains(s)) {
                    continue;
                }
                let covered = writes.iter().any(|w2| w2.pos > w.pos && w2.pos < r.pos && dominates(w2, r));
                if !covered {
                    bad.insert(r.name.clone());
                }
            }
            for l in r.scopes.iter().filter(|s| self.loop_scopes.contains(s)) {
                let later = writes.iter().any(|w| w.pos > r.pos && w.scopes.contains(l) && !w.binding);
                if later {
                    let covered = writes.iter().any(|w2| w2.pos < r.pos && w2.scopes.contains(l) && dominates(w2, r));
                    if !covered {
                        bad.insert(r.name.clone());
                    }
                }
            }
        }
        for b in bad {
            if !self.shared.contains(&b) {
                self.escaping.insert(b);
            }
        }
    }
}

fn negate(c: &str) -> String {
    if c.contains(" and ") || c.contains(" or ") || c.contains(" is ") || c.contains(" == ") || c.contains(" != ") || c.contains(" in ") || c.contains(['<', '>']) {
        format!("not ({c})")
    } else {
        format!("not {c}")
    }
}

fn paren_if_or(s: &str) -> String {
    if s.starts_with('(') && s.ends_with(')') {
        s.to_string()
    } else if s.contains(" or ") || s.contains(" and ") {
        format!("({s})")
    } else {
        s.to_string()
    }
}

/// `(x | size)` at the very start of an output stays as is; plain parens around a whole path go.
fn strip_parens(s: String) -> String {
    s
}

fn comment_text(inner: &str) -> String {
    inner.trim().replace("#}", "# }")
}

/// The spaces before the line a tag sits on (for `{% liquid %}` lines).
fn line_indent(tok: &TagToken) -> String {
    let src: &Src = &tok.src;
    let mut i = tok.begin;
    while i > 0 && src[i - 1] != '\n' {
        i -= 1;
    }
    src[i..tok.begin].iter().take_while(|c| **c == ' ' || **c == '\t').collect()
}

pub fn locale_text(locale: &LValue, key: &str) -> Option<String> {
    let mut node = locale.clone();
    for part in key.split('.') {
        node = crate::liquid::context::read_property(&node, &LValue::from(part));
    }
    node.as_str().map(str::to_string)
}

/// Converts one body. `reasons` empty = converted.
pub fn convert(source: &str, cx: &FileCx) -> Converted {
    let first = convert_pass(source, cx, BTreeSet::new());
    match first {
        Err(c) => c,
        Ok((c, escaping)) if escaping.is_empty() => c,
        Ok((_, escaping)) => match convert_pass(source, cx, escaping) {
            Err(c) => c,
            Ok((mut c, left)) => {
                for b in left {
                    c.reasons.push(format!("set-escapes-scope:{b}"));
                }
                c
            }
        },
    }
}

fn convert_pass(source: &str, cx: &FileCx, shared: BTreeSet<String>) -> Result<(Converted, BTreeSet<String>), Converted> {
    let nodes = match super::tree::parse(source) {
        Ok(n) => n,
        Err(e) => return Err(Converted { reasons: vec![format!("liquid-parse:{e}")], ..Default::default() }),
    };
    let ns = if source.contains("vars") { "vars_ns".to_string() } else { "vars".to_string() };
    let mut c = Conv {
        cx,
        pieces: Vec::new(),
        reasons: BTreeSet::new(),
        includes: Vec::new(),
        classes: HashMap::new(),
        block_vars: HashSet::new(),
        block_lists: HashSet::new(),
        direct_blocks: HashSet::new(),
        loops: 0,
        scope_stack: Vec::new(),
        loop_scopes: HashSet::new(),
        branch_stack: Vec::new(),
        next_scope: 0,
        events: Vec::new(),
        liquid_indent: None,
        liquid_first: true,
        locals: BTreeSet::new(),
        shared,
        aliases: HashSet::new(),
        ns,
        escaping: BTreeSet::new(),
    };
    if matches!(cx.kind, FileKind::Part) {
        c.block_vars.insert("block".into());
    }
    if !c.shared.is_empty() {
        c.pieces.push(ws::tag(Kind::Block, format!("set {} = namespace()", c.ns)));
        c.pieces.push(ws::text("\n", ""));
    }
    let _ = c.nodes(&nodes);
    c.check_scopes();
    // Free reads: names read before the file set them.
    let mut set_so_far: HashSet<String> = HashSet::new();
    let mut free = BTreeSet::new();
    for e in &c.events {
        if e.write {
            set_so_far.insert(e.name.clone());
        } else if !set_so_far.contains(&e.name) {
            free.insert(e.name.clone());
        }
    }
    let mut pieces = std::mem::take(&mut c.pieces);
    // The loader trims the body's end and would take a trailing `<style>` as section CSS: end
    // with a comment when that would change the output.
    let needed_end: String = pieces
        .iter()
        .rev()
        .find_map(|p| match p {
            Piece::Text { needed, .. } if !needed.is_empty() => Some(needed.clone()),
            Piece::Tag { .. } => Some(String::new()),
            _ => None,
        })
        .unwrap_or_default();
    let raw_end_ws = matches!(pieces.last(), Some(Piece::Text { raw, .. }) if raw.ends_with(char::is_whitespace));
    if needed_end.ends_with(char::is_whitespace) || needed_end.trim_end().ends_with("</style>") || raw_end_ws {
        pieces.push(ws::tag(Kind::Comment, "end"));
    }
    let (body, relaid) = ws::assemble(pieces);
    let mut locals: BTreeSet<String> = c.locals.difference(&c.shared).cloned().collect();
    if !c.shared.is_empty() {
        locals.insert(c.ns.clone());
    }
    let escaping = std::mem::take(&mut c.escaping);
    Ok((Converted { body, reasons: c.reasons.into_iter().collect(), includes: c.includes, free, locals, relaid }, escaping))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cx_section() -> (HashMap<String, SettingInfo>, LValue) {
        let mut s = HashMap::new();
        s.insert("heading".into(), SettingInfo { kind: "text".into(), class: Class::Plain });
        s.insert("show".into(), SettingInfo { kind: "checkbox".into(), class: Class::Inert });
        (s, LValue::Undefined)
    }

    fn conv(src: &str) -> Converted {
        let (settings, locale) = cx_section();
        let f = |_: &str| true;
        let cx = FileCx { kind: FileKind::Section, settings, block_settings: HashSet::new(), has_filter: &f, locale: &locale, hide: BTreeMap::new() };
        convert(src, &cx)
    }

    #[test]
    fn settings_and_escape() {
        let c = conv("<h2>{{ section.settings.heading | escape }}</h2>{{ section.settings.heading }}");
        assert!(c.reasons.is_empty(), "{:?}", c.reasons);
        assert_eq!(c.body, "<h2>{{ heading }}</h2>{{ heading | safe }}");
    }

    #[test]
    fn ifs_and_loops() {
        let c = conv("{%- if section.settings.show and section.settings.heading != blank -%}\n  <p>x</p>\n{%- endif -%}\n{% for block in section.blocks limit: 2 %}{{ block.settings.title }}{{ forloop.index }}{% endfor %}");
        assert!(c.reasons.is_empty(), "{:?}", c.reasons);
        assert!(c.body.contains("if show and heading is not blank"), "{}", c.body);
        assert!(c.body.contains("for block in blocks[:2]"), "{}", c.body);
        assert!(c.body.contains("{{ block.title | safe }}{{ loop.index }}"), "{}", c.body);
    }

    #[test]
    fn set_in_loop_uses_namespace() {
        let c = conv("{% for x in (1..3) %}{% assign n = x %}{% endfor %}{{ n }}");
        assert!(c.reasons.is_empty(), "{:?}", c.reasons);
        assert_eq!(c.body, "{% set vars = namespace() %}\n{% for x in range(1, 4) %}{% set vars.n = x %}{% endfor %}{{ vars.n | safe }}");
    }

    #[test]
    fn render_with_args() {
        let c = conv("{% render 'card', product: product, show: true %}");
        assert!(c.reasons.is_empty(), "{:?}", c.reasons);
        assert_eq!(c.body, "{% with product=product, show=true %}{% include \"card\" %}{% endwith %}");
    }

    #[test]
    fn app_blocks_and_content_for() {
        let c = conv("{% for block in section.blocks %}{% render block %}{% endfor %}{% content_for 'blocks' %}{% content_for 'block', type: 'x', id: 'y', closest.product: product %}");
        assert!(c.reasons.is_empty(), "{:?}", c.reasons);
        assert!(c.body.contains("{{ shopify_app_block(block) }}"), "{}", c.body);
        assert!(c.body.contains("{{ shopify_content_for(\"blocks\", []) }}"), "{}", c.body);
        assert!(c.body.contains("shopify_content_for(\"block\", [[\"type\", \"x\"], [\"id\", \"y\"], [\"closest__product\", product]])"), "{}", c.body);
        // A snippet name from a variable with arguments is still not something we can say.
        assert!(!conv("{% render name, a: 1 %}").reasons.is_empty());
    }
}

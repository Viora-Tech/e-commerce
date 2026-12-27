//! Whitespace: the converted file is a list of pieces (text and MiniJinja tags). For each text
//! between two tags this picks the tags' markers (`{%-`, `{%+`, none) so MiniJinja, with
//! `trim_blocks` + `lstrip_blocks` on (the section engine's rules, `jinja::env`), prints exactly
//! the text Liquid printed. No marker is preferred, then `-`; when none fits, the text Liquid
//! printed is written instead of the original (still exact, just laid out differently).
//!
//! The rules are MiniJinja 3.1's lexer, copied: a block or comment tag's `%}` with no marker eats
//! one following newline (`skip_nl`); with no marker its `{%` strips the spaces before it when
//! only spaces stand between it and the start of its line (`lstrip_block`); `-` trims all
//! whitespace on that side; `+` keeps everything. `{{ }}` only reacts to `-`.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Block,
    Comment,
    Var,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mark {
    None,
    Minus,
    Plus,
}

#[derive(Clone, Debug)]
#[allow(dead_code)]
pub enum Piece {
    Text { raw: String, needed: String },
    Tag { kind: Kind, inner: String, l: Mark, r: Mark, raw_open: bool, raw_close: bool },
}

pub fn tag(kind: Kind, inner: impl Into<String>) -> Piece {
    Piece::Tag { kind, inner: inner.into(), l: Mark::None, r: Mark::None, raw_open: false, raw_close: false }
}

pub fn text(raw: impl Into<String>, needed: impl Into<String>) -> Piece {
    Piece::Text { raw: raw.into(), needed: needed.into() }
}

fn is_ws(c: char) -> bool {
    c.is_whitespace()
}

fn skip_nl(s: &str) -> &str {
    let s = s.strip_prefix('\n').unwrap_or(s);
    s.strip_prefix('\r').unwrap_or(s)
}

fn lstrip_block(s: &str) -> &str {
    let trimmed = s.trim_end_matches(|x: char| x.is_whitespace() && x != '\n' && x != '\r');
    if trimmed.is_empty() || trimmed.ends_with('\n') {
        trimmed
    } else {
        s
    }
}

/// Whether a block tag right after `raw` starts its line (`should_lstrip_block`).
fn at_line_start(raw: &str, has_before: bool) -> bool {
    for c in raw.chars().rev() {
        if c == '\n' || c == '\r' {
            return true;
        } else if !is_ws(c) {
            return false;
        }
    }
    !has_before
}

/// What MiniJinja prints for `raw` between `a` (kind, right marker) and `b` (kind, left marker).
pub fn simulate(raw: &str, a: Option<(Kind, Mark)>, b: Option<(Kind, Mark)>, in_raw: bool) -> String {
    let head: &str = match a {
        None => raw,
        Some((_, Mark::Minus)) => raw.trim_start(),
        Some((Kind::Var, _)) | Some((_, Mark::Plus)) => raw,
        Some((_, Mark::None)) => {
            if in_raw {
                let s = raw.strip_prefix('\r').unwrap_or(raw);
                s.strip_prefix('\n').unwrap_or(s)
            } else {
                skip_nl(raw)
            }
        }
    };
    let out: &str = match b {
        None => head,
        Some((_, Mark::Minus)) => head.trim_end(),
        Some((Kind::Var, _)) | Some((_, Mark::Plus)) => head,
        Some((_, Mark::None)) => {
            if in_raw || at_line_start(raw, a.is_some()) {
                lstrip_block(head)
            } else {
                head
            }
        }
    };
    out.to_string()
}

fn marks(kind: Option<Kind>) -> &'static [Mark] {
    match kind {
        None => &[Mark::None],
        Some(Kind::Var) => &[Mark::None, Mark::Minus],
        Some(_) => &[Mark::None, Mark::Minus, Mark::Plus],
    }
}

fn cost(m: Mark) -> u32 {
    match m {
        Mark::None => 0,
        Mark::Minus => 1,
        Mark::Plus => 3,
    }
}

/// Picks markers for every text and writes the template. Counts how many texts had to be written
/// as Liquid printed them (`relaid`).
pub fn assemble(mut pieces: Vec<Piece>) -> (String, usize) {
    // Merge neighbouring texts.
    let mut merged: Vec<Piece> = Vec::new();
    for p in pieces.drain(..) {
        if let (Piece::Text { raw, needed }, Some(Piece::Text { raw: r0, needed: n0 })) = (&p, merged.last_mut()) {
            r0.push_str(raw);
            n0.push_str(needed);
            continue;
        }
        merged.push(p);
    }
    // Make sure a tag sits between every two... (texts are already merged); add empty texts
    // between adjacent tags so each gap is decided once.
    let mut items: Vec<Piece> = Vec::new();
    for p in merged {
        let need_gap = matches!(p, Piece::Tag { .. }) && matches!(items.last(), Some(Piece::Tag { .. }));
        if need_gap {
            items.push(text("", ""));
        }
        items.push(p);
    }
    let mut relaid = 0;
    let n = items.len();
    for i in 0..n {
        let Piece::Text { raw, needed } = items[i].clone() else { continue };
        let a = if i > 0 { tag_info(&items[i - 1], true) } else { None };
        let b = if i + 1 < n { tag_info(&items[i + 1], false) } else { None };
        let in_raw = i > 0 && matches!(items[i - 1], Piece::Tag { raw_open: true, .. });
        let block_before = matches!(a, Some((Kind::Block | Kind::Comment, _)));
        // (text to write, extra cost, written as Liquid printed it)
        let mut bases: Vec<(String, u32, bool)> = vec![(raw.clone(), 0, false)];
        if block_before && !in_raw {
            // An extra newline for `%}` to eat reads better than `+%}`.
            bases.push((format!("\n{raw}"), 1, false));
        }
        bases.push((needed.clone(), 4, true));
        let mut best: Option<(u32, Mark, Mark, usize)> = None;
        for (bi, (base, extra, _)) in bases.iter().enumerate() {
            for &ma in marks(a.map(|x| x.0)) {
                for &mb in marks(b.map(|x| x.0)) {
                    let got = simulate(base, a.map(|x| (x.0, ma)), b.map(|x| (x.0, mb)), in_raw);
                    if got == needed {
                        let c = cost(ma) + cost(mb) + extra;
                        if best.map_or(true, |x| c < x.0) {
                            best = Some((c, ma, mb, bi));
                        }
                    }
                }
            }
        }
        let (ma, mb) = match best {
            Some((_, ma, mb, bi)) => {
                let (base, _, relay) = &bases[bi];
                if *relay && raw != needed {
                    relaid += 1;
                }
                items[i] = text(base.clone(), needed.clone());
                (ma, mb)
            }
            None => {
                relaid += 1;
                items[i] = text(needed.clone(), needed.clone());
                let keep = |k: Option<(Kind, Mark)>| if matches!(k, Some((Kind::Var, _))) { Mark::None } else { Mark::Plus };
                (keep(a), keep(b))
            }
        };
        if i > 0 {
            if let Piece::Tag { r, .. } = &mut items[i - 1] {
                *r = ma;
            }
        }
        if i + 1 < n {
            if let Piece::Tag { l, .. } = &mut items[i + 1] {
                *l = mb;
            }
        }
    }
    let mut out = String::new();
    for p in &items {
        match p {
            Piece::Text { raw, .. } => out.push_str(raw),
            Piece::Tag { kind, inner, l, r, .. } => {
                let (o, c) = match kind {
                    Kind::Block => ("{%", "%}"),
                    Kind::Comment => ("{#", "#}"),
                    Kind::Var => ("{{", "}}"),
                };
                out.push_str(o);
                out.push_str(mark_str(*l));
                out.push(' ');
                out.push_str(inner);
                out.push(' ');
                out.push_str(mark_str(*r));
                out.push_str(c);
            }
        }
    }
    (out, relaid)
}

fn mark_str(m: Mark) -> &'static str {
    match m {
        Mark::None => "",
        Mark::Minus => "-",
        Mark::Plus => "+",
    }
}

fn tag_info(p: &Piece, _left_of_text: bool) -> Option<(Kind, Mark)> {
    match p {
        Piece::Tag { kind, .. } => Some((*kind, Mark::None)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_line_tag_leaves_nothing() {
        assert_eq!(simulate("\n  ", Some((Kind::Block, Mark::None)), Some((Kind::Block, Mark::None)), false), "");
        assert_eq!(simulate("x\n  ", None, Some((Kind::Block, Mark::None)), false), "x\n");
        assert_eq!(simulate("  ", Some((Kind::Var, Mark::None)), Some((Kind::Block, Mark::None)), false), "  ");
    }

    #[test]
    fn picks_markers() {
        let (s, relaid) = assemble(vec![text("<a>\n  ", "<a>"), tag(Kind::Block, "if x"), text("\n  <b>\n", "\n  <b>\n"), tag(Kind::Block, "endif")]);
        assert_eq!(relaid, 0);
        assert_eq!(s, "<a>\n  {%- if x %}\n\n  <b>\n{% endif %}");
    }
}

//! A Liquid file as a tree, built from our Liquid engine's own tokens (`liquid::lexer`): no second
//! Liquid parser. Block tags (`if`, `for`, `case`, `capture`, `form`...) hold their branches;
//! `comment`, `doc`, `raw` and `schema` keep their inner text as written.
//!
//! Every text keeps two forms: `raw` (as written) and `needed` (what Liquid prints after the
//! `{%-`/`-%}` trimming the lexer already did). The writer picks MiniJinja whitespace markers so
//! the converted file prints `needed` byte for byte (`ws.rs`).

use crate::liquid::lexer::{html_content, Src, TagToken, Tokenizer, TopToken};

#[derive(Clone)]
pub enum Node {
    Text { raw: String, needed: String },
    /// `{{ ... }}`: the source of what is inside, and the token (for its tokenizer).
    #[allow(dead_code)]
    Output { src: Src, content: (usize, usize), text: String },
    Tag(Tag),
}

#[derive(Clone)]
pub struct Branch {
    /// `elsif` / `else` / `when` that opened this branch (none for the first one).
    pub tok: Option<TagToken>,
    pub nodes: Vec<Node>,
}

#[derive(Clone)]
pub struct Tag {
    pub tok: TagToken,
    pub branches: Vec<Branch>,
    /// Inner text of `comment`, `doc`, `raw`, `schema` (as written).
    pub inner: Option<String>,
    /// Nodes of a `{% liquid %}` tag (its lines as tags).
    pub lines: Option<Vec<Node>>,
    #[allow(dead_code)]
    pub closed: bool,
}

/// (middle tags, end tag) of a block tag.
fn block_spec(name: &str) -> Option<(&'static [&'static str], String)> {
    let mids: &'static [&'static str] = match name {
        "if" | "unless" => &["elsif", "else"],
        "case" => &["when", "else"],
        "for" => &["else"],
        "tablerow" | "capture" | "form" | "paginate" | "style" | "stylesheet" | "javascript" => &[],
        _ => return None,
    };
    Some((mids, format!("end{name}")))
}

fn opaque(name: &str) -> bool {
    matches!(name, "comment" | "doc" | "schema" | "raw")
}

pub fn parse(source: &str) -> Result<Vec<Node>, String> {
    let mut tk = Tokenizer::from_str(source);
    let tokens = tk.read_top_level_tokens().map_err(|e| format!("{e}"))?;
    let mut i = 0;
    let (nodes, stop) = parse_nodes(&tokens, &mut i, &[])?;
    if let Some(t) = stop {
        return Err(format!("unexpected {{% {} %}}", t.name));
    }
    Ok(nodes)
}

fn src_text(src: &Src, a: usize, b: usize) -> String {
    if a >= b {
        String::new()
    } else {
        src[a..b.min(src.len())].iter().collect()
    }
}

fn parse_nodes(tokens: &[TopToken], i: &mut usize, stops: &[&str]) -> Result<(Vec<Node>, Option<TagToken>), String> {
    let mut out = Vec::new();
    while *i < tokens.len() {
        let tok = tokens[*i].clone();
        *i += 1;
        match &tok {
            TopToken::Html { .. } => out.push(Node::Text { raw: tok.text(), needed: html_content(&tok) }),
            TopToken::Output { src, content, .. } => {
                out.push(Node::Output { src: src.clone(), content: *content, text: src_text(src, content.0, content.1) })
            }
            TopToken::Tag(t) => {
                if stops.contains(&t.name.as_str()) {
                    return Ok((out, Some(t.clone())));
                }
                out.push(parse_tag(t.clone(), tokens, i)?);
            }
        }
    }
    Ok((out, None))
}

fn parse_tag(t: TagToken, tokens: &[TopToken], i: &mut usize) -> Result<Node, String> {
    let name = t.name.clone();
    if name == "liquid" {
        let mut tk = t.tokenizer();
        let lines = tk.read_liquid_tag_tokens().map_err(|e| format!("{e}"))?;
        let mut j = 0;
        let (nodes, stop) = parse_nodes(&lines, &mut j, &[])?;
        if let Some(s) = stop {
            return Err(format!("unexpected {} in liquid tag", s.name));
        }
        return Ok(Node::Tag(Tag { tok: t, branches: vec![], inner: None, lines: Some(nodes), closed: true }));
    }
    if opaque(&name) {
        let end = format!("end{name}");
        let start = t.end;
        while *i < tokens.len() {
            let tok = &tokens[*i];
            *i += 1;
            if let TopToken::Tag(e) = tok {
                if e.name == end {
                    let inner = src_text(&t.src, start, e.begin);
                    return Ok(Node::Tag(Tag {
                        tok: t.clone(),
                        branches: vec![],
                        inner: Some(inner),
                        lines: None,
                        closed: true,
                    }));
                }
            }
        }
        return Err(format!("tag {name} not closed"));
    }
    let Some((mids, end)) = block_spec(&name) else {
        return Ok(Node::Tag(Tag { tok: t, branches: vec![], inner: None, lines: None, closed: true }));
    };
    let mut stops: Vec<&str> = mids.to_vec();
    stops.push(end.as_str());
    let mut branches = Vec::new();
    let mut opener: Option<TagToken> = None;
    loop {
        let (nodes, stop) = parse_nodes(tokens, i, &stops)?;
        branches.push(Branch { tok: opener.take(), nodes });
        match stop {
            None => return Err(format!("tag {name} not closed")),
            Some(s) if s.name == end => break,
            Some(s) => opener = Some(s),
        }
    }
    Ok(Node::Tag(Tag { tok: t, branches, inner: None, lines: None, closed: true }))
}

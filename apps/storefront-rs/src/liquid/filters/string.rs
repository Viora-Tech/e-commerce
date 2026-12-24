//! String filters: `append`, `prepend`, `lstrip`, `rstrip`, `strip`, `downcase`, `upcase`,
//! `capitalize`, `remove`, `remove_first`, `remove_last`, `replace`, `replace_first`,
//! `replace_last`, `split`, `strip_newlines`, `squish`, `truncate`, `truncatewords`,
//! `normalize_whitespace`, `number_of_words`, `array_to_sentence_string`.
//! Lengths count UTF-16 units, as in JavaScript.

use crate::liquid::engine::Engine;
use crate::liquid::error::Error;
use crate::liquid::filters::html::replace_newlines;
use crate::liquid::value::*;
use std::collections::HashSet;

fn s(v: &Value) -> String {
    stringify(v)
}

fn trim_start_set(st: &str, set: &HashSet<char>) -> usize {
    st.char_indices().find(|(_, c)| !set.contains(c)).map_or(st.len(), |(i, _)| i)
}
fn trim_end_set(st: &str, set: &HashSet<char>, start: usize) -> usize {
    let mut end = st.len();
    for (i, c) in st[start..].char_indices().rev() {
        if !set.contains(&c) {
            break;
        }
        end = start + i;
    }
    end
}

/// JavaScript `/\s+/` split.
fn split_ws(st: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut in_ws = false;
    for (i, c) in st.char_indices() {
        if js_space(c) {
            if !in_ws {
                out.push(&st[start..i]);
                in_ws = true;
            }
        } else if in_ws {
            start = i;
            in_ws = false;
        }
    }
    out.push(if in_ws { "" } else { &st[start..] });
    out
}

fn collapse_ws(st: &str) -> String {
    let mut out = String::with_capacity(st.len());
    let mut in_ws = false;
    for c in st.chars() {
        if js_space(c) {
            if !in_ws {
                out.push(' ');
            }
            in_ws = true;
        } else {
            out.push(c);
            in_ws = false;
        }
    }
    out
}

/// JavaScript `str.split(sep)` (empty separator: one item per UTF-16 unit).
pub fn js_split(st: &str, sep: &str) -> Vec<String> {
    if sep.is_empty() {
        let units: Vec<u16> = st.encode_utf16().collect();
        return units.iter().map(|u| String::from_utf16_lossy(&[*u])).collect();
    }
    st.split(sep).map(|x| x.to_string()).collect()
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x3400..=0x4DBF | 0x3040..=0x309F | 0x30A0..=0x30FF | 0xAC00..=0xD7AF)
}

pub fn register(e: &mut Engine) {
    e.register_filter("append", |ctx, v, a| {
        if a.len() != 1 {
            return Err(Error::render("append expect 2 arguments"));
        }
        let (l, r) = (s(&v), s(&a.js(0)));
        ctx.use_memory((l.len() + r.len()) as f64)?;
        Ok(Value::from(l + &r))
    });
    e.register_filter("prepend", |ctx, v, a| {
        if a.len() != 1 {
            return Err(Error::render("prepend expect 2 arguments"));
        }
        let (l, r) = (s(&v), s(&a.js(0)));
        ctx.use_memory((l.len() + r.len()) as f64)?;
        Ok(Value::from(r + &l))
    });
    e.register_filter("lstrip", |_, v, a| {
        let st = s(&v);
        let chars = a.js(0);
        Ok(Value::from(if crate::liquid::filters::array::js_truthy(&chars) {
            let set: HashSet<char> = s(&chars).chars().collect();
            st[trim_start_set(&st, &set)..].to_string()
        } else {
            st.trim_start_matches(js_space).to_string()
        }))
    });
    e.register_filter("rstrip", |_, v, a| {
        let st = s(&v);
        let chars = a.js(0);
        Ok(Value::from(if crate::liquid::filters::array::js_truthy(&chars) {
            let set: HashSet<char> = s(&chars).chars().collect();
            st[..trim_end_set(&st, &set, 0)].to_string()
        } else {
            st.trim_end_matches(js_space).to_string()
        }))
    });
    e.register_filter("strip", |_, v, a| {
        let st = s(&v);
        let chars = a.js(0);
        Ok(Value::from(if crate::liquid::filters::array::js_truthy(&chars) {
            let set: HashSet<char> = s(&chars).chars().collect();
            let start = trim_start_set(&st, &set);
            st[start..trim_end_set(&st, &set, start)].to_string()
        } else {
            st.trim_matches(js_space).to_string()
        }))
    });
    e.register_filter("downcase", |_, v, _| Ok(Value::from(s(&v).to_lowercase())));
    e.register_filter("upcase", |_, v, _| Ok(Value::from(s(&v).to_uppercase())));
    e.register_filter("capitalize", |_, v, _| {
        let st = s(&v);
        let n = utf16_len(&st);
        if n == 0 {
            return Ok(Value::from(""));
        }
        Ok(Value::from(utf16_slice(&st, 0, 1).to_uppercase() + &utf16_slice(&st, 1, n).to_lowercase()))
    });
    e.register_filter("remove", |_, v, a| Ok(Value::from(js_split(&s(&v), &s(&a.js(0))).join(""))));
    e.register_filter("remove_first", |_, v, a| Ok(Value::from(s(&v).replacen(&s(&a.js(0)), "", 1))));
    e.register_filter("remove_last", |_, v, a| {
        let (st, p) = (s(&v), s(&a.js(0)));
        Ok(Value::from(match st.rfind(&p) {
            None => st,
            Some(i) => format!("{}{}", &st[..i], &st[i + p.len()..]),
        }))
    });
    e.register_filter("replace", |ctx, v, a| {
        let (st, p, r) = (s(&v), s(&a.js(0)), s(&a.js(1)));
        let parts = js_split(&st, &p);
        ctx.use_memory(st.len() as f64 + (parts.len() as f64 - 1.0) * (r.len() as f64 - p.len() as f64))?;
        Ok(Value::from(parts.join(&r)))
    });
    e.register_filter("replace_first", |_, v, a| Ok(Value::from(s(&v).replacen(&s(&a.js(0)), &s(&a.js(1)), 1))));
    e.register_filter("replace_last", |_, v, a| {
        let (st, p, r) = (s(&v), s(&a.js(0)), s(&a.js(1)));
        Ok(Value::from(match st.rfind(&p) {
            None => st,
            Some(i) => format!("{}{}{}", &st[..i], r, &st[i + p.len()..]),
        }))
    });
    e.register_filter("split", |_, v, a| {
        let mut parts = js_split(&s(&v), &s(&a.js(0)));
        while parts.last().map_or(false, |x| x.is_empty()) {
            parts.pop();
        }
        Ok(Value::from(parts.into_iter().map(Value::from).collect::<Vec<_>>()))
    });
    e.register_filter("strip_newlines", |_, v, _| Ok(Value::from(replace_newlines(&s(&v), ""))));
    e.register_filter("squish", |_, v, _| Ok(Value::from(collapse_ws(&s(&v)).trim_matches(js_space).to_string())));
    e.register_filter("truncate", |_, v, a| {
        let st = s(&v);
        let l = if a.has(0) && !matches!(a.js(0), Value::Undefined) { js_number(&a.js(0)) } else { 50.0 };
        let o = if a.has(1) && !matches!(a.js(1), Value::Undefined) { s(&a.js(1)) } else { "...".into() };
        let len = utf16_len(&st);
        if (len as f64) <= l {
            return Ok(v);
        }
        let end = js_rel_index(l - utf16_len(&o) as f64, len);
        let end = if l - (utf16_len(&o) as f64) < 0.0 { 0 } else { end };
        Ok(Value::from(utf16_slice(&st, 0, end) + &o))
    });
    e.register_filter("truncatewords", |_, v, a| {
        let st = s(&v);
        let mut words = if a.has(0) && !matches!(a.js(0), Value::Undefined) { js_number(&a.js(0)) } else { 15.0 };
        let o = if a.has(1) && !matches!(a.js(1), Value::Undefined) { s(&a.js(1)) } else { "...".into() };
        let trimmed = st.trim_start_matches(js_space);
        let arr = split_ws(trimmed);
        if words <= 0.0 || words.is_nan() {
            words = 1.0;
        }
        let take = js_rel_index(words, arr.len());
        let mut ret = arr[..take].join(" ");
        if arr.len() as f64 >= words {
            ret += &o;
        }
        Ok(Value::from(ret))
    });
    e.register_filter("normalize_whitespace", |_, v, _| Ok(Value::from(collapse_ws(&s(&v)))));
    e.register_filter("number_of_words", |_, v, a| {
        let st = s(&v);
        let t = st.trim_matches(js_space);
        if t.is_empty() {
            return Ok(Value::Num(0.0));
        }
        let mode = a.js(0);
        let cjk = t.chars().filter(|c| is_cjk(*c)).count();
        let non_cjk_words = || {
            let mut n = 0;
            let mut in_word = false;
            for c in t.chars() {
                let w = !is_cjk(c) && !js_space(c);
                if w && !in_word {
                    n += 1;
                }
                in_word = w;
            }
            n
        };
        let n = match mode.as_str() {
            Some("cjk") => cjk + non_cjk_words(),
            Some("auto") if cjk > 0 => cjk + non_cjk_words(),
            _ => split_ws(t).len(),
        };
        Ok(Value::Num(n as f64))
    });
    e.register_filter("array_to_sentence_string", |_, v, a| {
        let connector = if a.has(0) && !matches!(a.js(0), Value::Undefined) { s(&a.js(0)) } else { "and".into() };
        let Value::Array(arr) = &v else {
            return Err(Error::render("array.slice(...).join is not a function"));
        };
        let js = |x: &Value| if x.is_nil() { String::new() } else { js_string(x) };
        Ok(match arr.len() {
            0 => Value::from(""),
            1 => arr[0].clone(),
            2 => Value::from(format!("{} {} {}", js_string(&arr[0]), connector, js_string(&arr[1]))),
            n => Value::from(format!(
                "{}, {} {}",
                arr[..n - 1].iter().map(js).collect::<Vec<_>>().join(", "),
                connector,
                js_string(&arr[n - 1])
            )),
        })
    });
}

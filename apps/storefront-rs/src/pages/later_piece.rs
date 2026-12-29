//! Later pieces of a Rust-drawn Blocks page: a Tabs group's other tabs and a Carousel's other
//! slides that hold products (`@commerce/blocks` `blocks-kit/later.ts`). React's page asks Next's
//! server action for them (`loadLaterBlocksAction` → `renderLaterBlocks`, storefront
//! lib/later-blocks.tsx) and gets React elements back; a page Rust drew has no React, so it asks
//! its own address again with `?_later=<id>,<id>` and Rust answers `{ "<id>": "<html>" }`.
//!
//! The same page address means the same proxy forward (`STOREFRONT_RS_PAGES`), market, theme
//! and template alternate (`?view=`), and the blocks are drawn with the page's own loaded data,
//! without later loading of their own (`renderLaterBlocks` gives no `loadLater`). Pieces are only
//! served for a page that came through `STOREFRONT_RS_PAGES` (`x-rs-page`): only then does the
//! page say it has them (`Content::rs_pieces`); otherwise it hands back as before.
use axum::body::Body;
use axum::http::{header, Response, StatusCode};
use serde_json::{Map, Value as Json};
use std::collections::HashSet;

/// The query key the page script asks with.
pub const KEY: &str = "_later";
/// `MAX_BLOCKS`: one group has at most this many tabs or slides to ask for.
const MAX_BLOCKS: usize = 40;

/// The ids asked for, or None when this is not a pieces request. An empty or too long list is
/// `Some(vec![])` (answered with `{}`, as the action answers).
pub fn wanted(query: &str) -> Option<Vec<String>> {
    let value = query.trim_start_matches('?').split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        (k == KEY).then_some(v)
    })?;
    let decoded = urlencoding_decode(value);
    let ids: Vec<String> = decoded.split(',').map(str::trim).filter(|s| !s.is_empty()).map(str::to_string).collect();
    Some(if ids.len() > MAX_BLOCKS { vec![] } else { ids })
}

/// `decodeURIComponent` for the ids (`+` stays `+`, as the script encodes spaces as `%20`).
fn urlencoding_decode(v: &str) -> String {
    let b = v.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16);
        if let (b'%', Some(&h), Some(&l)) = (b[i], b.get(i + 1), b.get(i + 2)) {
            if let (Some(h), Some(l)) = (hex(h), hex(l)) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn is_block(v: &Json) -> bool {
    v.get("type").is_some_and(Json::is_string) && v.get("props").is_some_and(Json::is_object)
}

/// `findBlocks`: the blocks with these ids anywhere in the sections, in page order. Nothing
/// hidden, and nothing inside something hidden; a found block is not searched further.
pub fn find<'a>(items: &'a [Json], ids: &HashSet<String>, out: &mut Vec<&'a Json>) {
    for item in items {
        if !is_block(item) || item.pointer("/props/_hidden") == Some(&Json::Bool(true)) {
            continue;
        }
        if item.pointer("/props/id").and_then(Json::as_str).is_some_and(|id| ids.contains(id)) {
            out.push(item);
            continue;
        }
        if let Some(props) = item.get("props").and_then(Json::as_object) {
            for v in props.values() {
                if let Some(list) = v.as_array().filter(|a| a.iter().any(is_block)) {
                    find(list, ids, out);
                }
            }
        }
    }
}

/// The answer: each found block's HTML by id. Never stored by a shared cache (it follows the
/// visitor's market like the page).
pub fn answer(pieces: Vec<(String, String)>) -> Response<Body> {
    let mut map = Map::new();
    for (id, html) in pieces {
        map.insert(id, Json::String(html));
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "private, no-store")
        .body(Body::from(Json::Object(map).to_string()))
        .unwrap()
}

/// The page script: `useLaterPieces` and `KitLaterPiece` for the kept places Rust wrote, in page
/// order (`ids`). Each group asks for all its places at once when a pointer or the keyboard
/// reaches it, or in a quiet moment once it is within a screen of view; a failed ask shows
/// "This part did not load." with Try again (twice failed: the page is fetched again).
pub fn script(ids: &[String]) -> String {
    let data = serde_json::to_string(ids).unwrap_or_else(|_| "[]".into()).replace('<', "\\u003c");
    format!(
        r#"(()=>{{const ids={data},places=[...document.querySelectorAll('[data-kit-later]')];if(places.length!==ids.length)return;const groups=new Map();places.forEach((el,i)=>{{const g=el.closest(':has(>span[hidden]:last-child)');if(!g)return;if(!groups.has(g))groups.set(g,[]);groups.get(g).push([el,ids[i]])}});
const idle=f=>{{const go=()=>('requestIdleCallback' in window?requestIdleCallback(f,{{timeout:2e3}}):setTimeout(f,200));document.readyState==='complete'?go():addEventListener('load',go,{{once:true}})}};
for(const [g,list] of groups){{let asking=false,fails=0;const fill=found=>{{for(const [el,id] of list){{el.style.removeProperty('min-height');el.innerHTML=found[id]??'';el.dataset.kitLater='ready';el.removeAttribute('aria-busy');el.dispatchEvent(new CustomEvent('commerce:piece-ready',{{bubbles:true}}))}}}};
const failed=()=>{{asking=false;fails++;for(const [el] of list){{if(el.dataset.kitLater==='ready')continue;el.setAttribute('aria-busy','false');el.innerHTML='<div class="flex flex-col items-center justify-center gap-3 p-6 text-sm text-(--muted-foreground)"><p>This part did not load.</p><button type="button" class="cursor-pointer border-0! bg-transparent! p-0! text-(--foreground)! underline outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)">Try again</button></div>';el.querySelector('button').addEventListener('click',()=>{{if(fails>1)location.reload();else ask()}})}}}};
const ask=()=>{{if(asking||!list.length)return;asking=true;const u=new URL(location.href);u.searchParams.set('{KEY}',list.map(x=>x[1]).join(','));fetch(u,{{credentials:'same-origin',headers:{{accept:'application/json'}}}}).then(r=>r.ok&&(r.headers.get('content-type')||'').includes('json')?r.json():Promise.reject(r.status)).then(fill,failed)}};
const near=new IntersectionObserver(es=>{{if(!es.some(e=>e.isIntersecting))return;near.disconnect();idle(ask)}},{{rootMargin:'100% 0px'}});near.observe(g);for(const s of ['pointerenter','pointerdown','focusin','keydown'])g.addEventListener(s,ask,{{passive:true}})}}}})()"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_ids() {
        assert_eq!(wanted("a=1&_later=x%2Cy,z"), Some(vec!["x".into(), "y".into(), "z".into()]));
        assert_eq!(wanted("a=1"), None);
        assert_eq!(wanted("_later="), Some(vec![]));
        let many = (0..41).map(|i| i.to_string()).collect::<Vec<_>>().join(",");
        assert_eq!(wanted(&format!("_later={many}")), Some(vec![]));
    }

    #[test]
    fn finds_blocks_in_page_order() {
        let items = vec![json!({ "type": "S", "props": { "id": "s", "content": [
            { "type": "A", "props": { "id": "a", "content": [{ "type": "B", "props": { "id": "b" } }] } },
            { "type": "H", "props": { "id": "h", "_hidden": true, "content": [{ "type": "C", "props": { "id": "c" } }] } },
            { "type": "D", "props": { "id": "d" } },
        ] } })];
        let ids: HashSet<String> = ["a", "b", "c", "d"].iter().map(|s| s.to_string()).collect();
        let mut out = vec![];
        find(&items, &ids, &mut out);
        let got: Vec<&str> = out.iter().map(|b| b["props"]["id"].as_str().unwrap()).collect();
        assert_eq!(got, vec!["a", "d"]);
    }
}

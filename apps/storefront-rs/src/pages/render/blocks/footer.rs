//! The footer group's blocks (and the announcement bar's kit section in the header group):
//! - `kit_section.rs`: KitSection (in its colour scheme box) and KitMarquee;
//! - `scheme.rs`: `schemeBox`, and a Group in a scheme of its own;
//! - `footer_leaves.rs`: BlocksFooter, Social icons, Icon, Divider, Payment icons, Copyright,
//!   Email signup;
//! - `footer_popup.rs`: MobileDock, SignupPopup, CookieBanner (no server HTML).
//!
//! What React's server HTML has and this port writes differently, on purpose:
//! - The newsletter forms (Email signup, signup popups) are Next server-action forms in React
//!   (`action=""` and `$ACTION_*` hidden inputs plain HTML cannot call). Here they post to
//!   `/theme-actions/newsletter` (the endpoint Liquid themes use; 303 back with
//!   `?form_posted=customer` or `customer_error`), with no hidden inputs; `script` sends them in
//!   the background as React's `useActionState` does.
//! - React's `useId` ids (`_R_…_`) count the whole page tree; here a signup's id is
//!   `bk-<block id>` and a popup's heading id `sp-<section id>-heading`.
use super::chrome::Base;
use super::{CardProduct, Writer};
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{json, Value as Json};
use std::collections::HashMap;

/// What only these blocks read from the store.
#[derive(Default)]
pub struct Data {
    /// The signup popups' products by handle (`loadProduct`): None when the store has no such
    /// product on sale. A handle missing from the map was never looked up (the popup hands back).
    pub products: HashMap<String, Option<CardProduct>>,
}

pub async fn load(_tx: &Tx<'_>, _base: &Base) -> Result<Data, AnyErr> {
    Ok(Data::default())
}

/// `load` with the footer group's sections: looks up the products its signup popups show.
pub async fn load_for(tx: &Tx<'_>, base: &Base, footer: &[Json]) -> Result<Data, AnyErr> {
    let mut data = load(tx, base).await?;
    let mut handles: Vec<String> = vec![];
    for item in footer.iter().filter(|i| !super::hidden(i) && i.get("type").and_then(Json::as_str) == Some("SignupPopup")) {
        let props = merged_popup(item);
        for h in super::footer_popup::wanted_handles(&props) {
            if !handles.contains(&h) {
                handles.push(h);
            }
        }
    }
    if !handles.is_empty() {
        let found = super::card_data::load(tx, &handles, super::card_data::COLLECTION_PICTURES).await?;
        for h in handles {
            let p = found.iter().find(|p| p.handle == h).cloned();
            data.products.insert(h, p);
        }
    }
    Ok(data)
}

pub fn writer(kind: &str) -> Option<Writer> {
    super::kit_section::writer(kind).or_else(|| super::footer_leaves::writer(kind)).or_else(|| super::footer_popup::writer(kind))
}

/// A popup's defaults under its saved props, as `draw` merges them.
fn merged_popup(item: &Json) -> Json {
    let mut props = match (super::footer_popup::writer("SignupPopup").expect("popup writer").defaults)() {
        Json::Object(o) => o,
        _ => Default::default(),
    };
    if let Some(saved) = item.get("props").and_then(Json::as_object) {
        for (k, v) in saved {
            props.insert(k.clone(), v.clone());
        }
    }
    Json::Object(props)
}

/// Every Email signup's success line by block id, through every slot of these trees.
fn signups(items: &[Json], out: &mut serde_json::Map<String, Json>) {
    for item in items {
        if super::hidden(item) {
            continue;
        }
        let props = item.get("props");
        if item.get("type").and_then(Json::as_str) == Some("BlocksEmailSignup") {
            if let Some(p) = props {
                let id = p.get("id").and_then(Json::as_str).unwrap_or("signup");
                out.insert(id.to_string(), Json::String(super::footer_leaves::signup_success(p)));
            }
        }
        if let Some(o) = props.and_then(Json::as_object) {
            for v in o.values() {
                if let Some(a) = v.as_array() {
                    signups(a, out);
                }
            }
        }
    }
}

/// The script's settings: each signup popup (in page order, top-level sections of the footer
/// group) and each Email signup's success line.
fn config(trees: &[&[Json]]) -> Json {
    let mut popups = vec![];
    let mut lines = serde_json::Map::new();
    for tree in trees {
        signups(tree, &mut lines);
        for item in tree.iter().filter(|i| !super::hidden(i) && i.get("type").and_then(Json::as_str) == Some("SignupPopup")) {
            let p = merged_popup(item);
            let txt = |k: &str| p.get(k).and_then(Json::as_str).unwrap_or("").to_string();
            let int = |k: &str| super::kit_section::js_number(p.get(k));
            let section = super::footer_popup::section_id(&p);
            popups.push(json!({
                "key": format!("zero-drift:popup:{section}"),
                "style": txt("style"),
                "where": txt("where"),
                "collections": txt("collections"),
                "trigger": txt("trigger"),
                "delay": int("delay"),
                "delayMobile": int("delayMobile"),
                "scroll": int("scroll"),
                "repeatDays": int("repeatDays"),
                "heading": super::footer_popup::heading_id(&section),
                "done": super::footer_popup::accented(&txt("successHeading")),
                "successText": txt("successText"),
                "code": txt("discountCode"),
            }));
        }
    }
    json!({ "popups": popups, "signups": lines })
}

/// The footer group's script as a whole `<script>` tag: the mobile dock's current link, Email
/// signups and signup popups sent in the background, the popups' timing (signup-popup-timing.ts:
/// same triggers, storage keys and one popup per page view). `trees` are the drawn header and
/// footer groups' sections (the popups are read from them in page order).
pub fn script(trees: &[&[Json]]) -> String {
    format!("<script>{}</script>", script_body(trees))
}

/// The script's body alone (the document adds the tag with the page's nonce).
pub fn script_body(trees: &[&[Json]]) -> String {
    let cfg = config(trees).to_string().replace('<', "\\u003c");
    SCRIPT.replace("__CFG__", &cfg)
}

const SCRIPT: &str = r#"(()=>{const C=__CFG__,D=document,W=window,DAY=864e5,P='zero-drift:',L='glide:';
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#x27;'}[c]));
const rd=(a,k)=>{try{const s=W[a],v=s.getItem(k);return v!==null||!k.startsWith(P)?v:s.getItem(L+k.slice(P.length))}catch{return null}};
const wr=(a,k,v)=>{try{W[a].setItem(k,v)}catch{}};
const send=async f=>{try{const r=await fetch(f.getAttribute('action'),{method:'POST',body:new FormData(f),credentials:'same-origin'});return r.ok&&new URL(r.url).searchParams.get('form_posted')==='customer'}catch{return false}};
const path=location.pathname;
for(const a of D.querySelectorAll('.mobile-dock__item:not(:last-child)>a.mobile-dock__link'))if(a.getAttribute('href')===path)a.setAttribute('aria-current','page');
for(const f of D.querySelectorAll('form[action="/theme-actions/newsletter"]:not(.signup-popup__form)')){const root=f.parentElement;f.addEventListener('submit',async e=>{e.preventDefault();const b=f.querySelector('button[type=submit]');if(b)b.disabled=true;const ok=await send(f);if(b)b.disabled=false;const inp=f.querySelector('input[type=email]'),sid=(inp?.id||'bk-signup-email').replace(/-email$/,'')+'-status';root.querySelector('[role=alert]')?.remove();if(ok){const p=D.createElement('p');p.setAttribute('role','status');p.className='m-0 text-sm text-(--muted-foreground)';p.textContent=C.signups[root.dataset.blockId]||'Thanks. Check your inbox to confirm.';f.replaceWith(p)}else{const p=D.createElement('p');p.id=sid;p.setAttribute('role','alert');p.className='m-0 text-xs text-(--muted-foreground)';p.textContent='Could not sign you up. Try again.';root.append(p);inp?.setAttribute('aria-describedby',sid)}})}
const els=[...D.querySelectorAll('.signup-popup')];if(!els.length)return;
const SUB=P+'subscribed',PAGES=P+'pages',SEEN=P+'popup-seen',QUIET=/^\/(cart|checkout|checkouts|account|password|login)(\/|$)/;let shown=false;
wr('sessionStorage',PAGES,String(Number(rd('sessionStorage',PAGES)??'0')+1));
const allowed=c=>{if(QUIET.test(path))return false;if(c.where!=='collections')return true;const m=/^\/collections\/([^/?#]+)/.exec(path);if(!m)return false;let h=m[1];try{h=decodeURIComponent(h)}catch{}return c.collections.split(',').map(x=>x.trim()).filter(Boolean).includes(h)};
const quiet=c=>{if(shown||rd('localStorage',SUB))return true;const s=rd('sessionStorage',SEEN);if(s&&s!==c.key)return true;const last=Number(rd('localStorage',c.key)??'0');return last>0&&Date.now()-last<Math.max(1,c.repeatDays)*DAY};
const phone=()=>!W.matchMedia('(pointer: fine)').matches||W.matchMedia('(max-width: 749px)').matches;
const consent=()=>D.querySelector('.cookie-banner:not(.cookie-banner--static)')!==null;
els.forEach((el,i)=>{const c=C.popups[i];if(!c||!allowed(c)||quiet(c))return;const card=el.querySelector('.signup-popup__card'),modal=['figure','split','simple'].includes(c.style);let last=null,state='hidden',retry,timer,focusT;
const onKey=e=>{if(e.key==='Escape')close()};
const close=()=>{if(state!=='open')return;state='closing';el.classList.remove('is-open');D.removeEventListener('keydown',onKey);clearTimeout(focusT);if(modal){D.documentElement.classList.remove('signup-popup-lock');last?.focus({preventScroll:true})}setTimeout(()=>{el.hidden=true;state='hidden'},450)};
const stop=()=>{clearTimeout(timer);W.removeEventListener('scroll',onScroll);D.removeEventListener('mouseout',onOut)};
const open=()=>{if(D.hidden||quiet(c)||state!=='hidden')return;if(consent()){clearTimeout(retry);retry=setTimeout(open,4000);return}stop();shown=true;wr('localStorage',c.key,String(Date.now()));wr('sessionStorage',SEEN,c.key);last=D.activeElement instanceof HTMLElement?D.activeElement:null;state='shown';el.hidden=false;setTimeout(()=>{state='open';el.classList.add('is-open');D.addEventListener('keydown',onKey);if(modal){D.documentElement.classList.add('signup-popup-lock');focusT=setTimeout(()=>{(card.querySelector('input[type="email"]')||card).focus({preventScroll:true})},450)}},30)};
const onOut=e=>{if(!e.relatedTarget&&e.clientY<=0)open()};
const depth=Math.min(Math.max(c.scroll,10),100);const onScroll=()=>{const r=D.documentElement.scrollHeight-W.innerHeight;if(r>0&&W.scrollY/r*100>=depth)open()};
el.querySelector('.signup-popup__close')?.addEventListener('click',close);el.querySelector('.signup-popup__scrim')?.addEventListener('click',close);el.querySelector('.signup-popup__dismiss')?.addEventListener('click',close);
const form=el.querySelector('.signup-popup__form');form?.addEventListener('submit',async e=>{e.preventDefault();const b=form.querySelector('button[type=submit]');if(b)b.disabled=true;const ok=await send(form);if(b)b.disabled=false;form.querySelector('.signup-popup__error')?.remove();if(!ok){const p=D.createElement('p');p.className='signup-popup__error';p.setAttribute('role','alert');p.textContent='Enter a valid email address.';form.querySelector('.signup-popup__field')?.before(p);return}wr('localStorage',SUB,String(Date.now()));const d=D.createElement('div');d.className='signup-popup__done';d.setAttribute('role','status');d.innerHTML='<h2 class="signup-popup__heading" id="'+esc(c.heading)+'">'+c.done+'</h2><p class="signup-popup__text">Check your inbox and tap the link we sent to confirm.</p>'+(c.code?'<p class="signup-popup__text">'+esc(c.successText)+'</p><div class="signup-popup__code"><span>'+esc(c.code)+'</span><button type="button">Copy</button></div>':'');form.replaceWith(d);const cb=d.querySelector('.signup-popup__code button');cb?.addEventListener('click',()=>{const done=()=>{cb.textContent='Copied'};try{navigator.clipboard.writeText(c.code).then(done,done)}catch{done()}})});
const ph=phone(),secs=Math.max(1,ph?c.delayMobile:c.delay);if(c.trigger==='exit'&&!ph)D.addEventListener('mouseout',onOut);else{const pages=Number(rd('sessionStorage',PAGES)??'1'),engaged=c.trigger!=='soon';if(!engaged||pages>=2){if(engaged)W.addEventListener('scroll',onScroll,{passive:true});timer=setTimeout(open,secs*1000)}}})})()"#;

#[cfg(test)]
mod tests {
    use super::super::chrome::{Base, Chrome};
    use super::super::{draw, Cx, Media, Page};
    use super::*;
    use std::cell::RefCell;

    const FOOTER_TREE: &str = include_str!("testdata/footer_tree.json");
    const ANNOUNCE_TREE: &str = include_str!("testdata/announce_tree.json");

    fn chrome() -> Chrome {
        let mut products = HashMap::new();
        products.insert(
            "hachiware-elisa-glasspad".to_string(),
            Some(CardProduct {
                id: "p1".into(),
                handle: "hachiware-elisa-glasspad".into(),
                title: "Hachiware Elisa Glasspad".into(),
                available: 3,
                images: vec![Media { url: "https://cdn.shopify.com/s/files/1/0676/0824/8486/files/Elisa_-Photoroom.png?v=1788297806".into(), ..Media::default() }],
                ..CardProduct::default()
            }),
        );
        products.insert("x2n-crazylight-gaming-mouse".into(), None);
        products.insert("pulsar-pro-series-susanto-x-2-0-gaming-mouse".into(), None);
        Chrome { base: Base { store_name: "Waimers".into(), year: 2026, cart_count: 0, ..Base::default() }, footer: Data { products }, ..Chrome::default() }
    }

    fn draw_items(items: &[Json], ch: &Chrome) -> (String, Vec<String>) {
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: Some(ch), product: None, pricing: None, content: None };
        let mut out = String::new();
        for i in items {
            draw(i, Cx { page: &page, card: None }, &mut out);
        }
        let skips = page.skips.borrow().clone();
        (out, skips)
    }

    fn tree(raw: &str) -> Vec<Json> {
        let v: Json = serde_json::from_str(raw).unwrap();
        v["content"].as_array().unwrap().clone()
    }

    /// Removes each element whose start tag has `data-block-id="<prefix>…"` (with what is in it).
    fn cut(html: &str, prefix: &str) -> String {
        let mut out = html.to_string();
        let needle = format!("data-block-id=\"{prefix}");
        while let Some(at) = out.find(&needle) {
            let start = out[..at].rfind('<').unwrap();
            let tag: String = out[start + 1..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
            let (open, close) = (format!("<{tag}"), format!("</{tag}>"));
            let mut depth = 0;
            let mut i = start;
            let end = loop {
                let next_open = out[i..].find(&open).map(|x| x + i);
                let next_close = out[i..].find(&close).map(|x| x + i).expect("closing tag");
                match next_open {
                    Some(o) if o < next_close => {
                        depth += 1;
                        i = o + open.len();
                    }
                    _ => {
                        depth -= 1;
                        i = next_close + close.len();
                        if depth == 0 {
                            break i;
                        }
                    }
                }
            };
            out.replace_range(start..end, "");
        }
        out
    }

    /// React's server-action form parts and `useId` ids, as this port writes them.
    fn norm_react(html: &str, ids: &[(&str, &str)]) -> String {
        let mut s = html.to_string();
        while let Some(at) = s.find("<input type=\"hidden\" name=\"$ACTION") {
            let end = s[at..].find("/>").unwrap() + at + 2;
            s.replace_range(at..end, "");
        }
        s = s.replace("action=\"\" encType", "action=\"/theme-actions/newsletter\" encType");
        for (from, to) in ids {
            s = s.replace(from, to);
        }
        s
    }

    fn fixture(name: &str) -> String {
        let raw = match name {
            "announce" => include_str!("testdata/announce_bar.html"),
            "newsletter" => include_str!("testdata/footer_newsletter.html"),
            "footer" => include_str!("testdata/footer_footer.html"),
            "dock" => include_str!("testdata/footer_dock.html"),
            _ => include_str!("testdata/footer_popups.html"),
        };
        raw.trim_end_matches(['\n', '\r']).to_string()
    }

    #[test]
    fn announcement_bar_matches_react() {
        let items = tree(ANNOUNCE_TREE);
        let ch = chrome();
        let (out, skips) = draw_items(&items[..1], &ch);
        assert!(skips.is_empty(), "{skips:?}");
        assert_eq!(out, fixture("announce"));
    }

    #[test]
    fn newsletter_section_matches_react() {
        let items = tree(FOOTER_TREE);
        let ch = chrome();
        let (out, skips) = draw_items(&items[0..1], &ch);
        assert!(skips.is_empty(), "{skips:?}");
        assert_eq!(out, norm_react(&fixture("newsletter"), &[("_R_l9j6babn5rlb_", "bk-BlocksEmailSignup-wm-newsletter-5")]));
    }

    #[test]
    fn footer_matches_react_around_menus_and_logo() {
        let items = tree(FOOTER_TREE);
        let ch = chrome();
        let (out, skips) = draw_items(&items[1..2], &ch);
        // Only the other helper's blocks (header.rs) may be missing.
        for s in &skips {
            assert!(["blocks:BlocksMenu", "blocks:BlocksLogo", "blocks:KitMarketPicker"].contains(&s.as_str()), "{skips:?}");
        }
        let strip = |h: &str| cut(&cut(&cut(h, "BlocksMenu-"), "BlocksLogo-"), "KitMarketPicker-");
        assert_eq!(strip(&out), strip(&fixture("footer")));
    }

    #[test]
    fn dock_matches_react() {
        let items = tree(FOOTER_TREE);
        let ch = chrome();
        let (out, skips) = draw_items(&items[2..3], &ch);
        assert!(skips.is_empty(), "{skips:?}");
        assert_eq!(out, fixture("dock"));
        let mut two = chrome();
        two.base.cart_count = 1;
        let (out, _) = draw_items(&items[2..3], &two);
        assert!(out.contains("<span class=\"mobile-dock__cart-count\">1</span></span><span class=\"mobile-dock__label text-caption\">Cart</span><span class=\"visually-hidden\">1 item in cart</span>"), "{out}");
    }

    #[test]
    fn popups_and_cookie_banner_match_react() {
        let items = tree(FOOTER_TREE);
        let ch = chrome();
        let (out, skips) = draw_items(&items[3..], &ch);
        assert!(skips.is_empty(), "{skips:?}");
        let want = norm_react(
            &fixture("popups"),
            &[
                ("_R_196babn5rlb_-heading", "sp-KitSection-wm-popup_figure-heading"),
                ("_R_1d6babn5rlb_-heading", "sp-KitSection-wm-popup_corner-heading"),
                ("_R_1f6babn5rlb_-heading", "sp-KitSection-wm-popup_feed-heading"),
            ],
        );
        assert_eq!(out, want);
    }

    #[test]
    fn popup_without_looked_up_products_hands_back() {
        let items = tree(FOOTER_TREE);
        let ch = Chrome::default();
        let (_, skips) = draw_items(&items[3..4], &ch);
        assert_eq!(skips, vec!["blocks:SignupPopup:products".to_string()]);
    }

    #[test]
    fn script_carries_the_popups() {
        let items = tree(FOOTER_TREE);
        let body = script_body(&[&items]);
        assert!(body.contains("\"key\":\"zero-drift:popup:KitSection-wm-popup_figure\""));
        assert!(body.contains("\"done\":\"You&#x27;re \\u003cem>in\\u003c/em>\""), "{body}");
        assert!(body.contains("\"BlocksEmailSignup-wm-newsletter-5\":\"Thanks. Check your inbox to confirm.\""));
        assert!(!body.contains("__CFG__"));
    }
}

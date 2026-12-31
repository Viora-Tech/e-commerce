//! What the browser does for a Card image with Scrub on as a film strip (`BlocksCardStrip` in
//! packages/blocks): the server draws only the cover (as React's first render does), so the
//! markup stays byte-equal to React's; this script then does what the React strip's handlers do.
//!
//! - A pointer (never a finger) entering the picture adds the product's other pictures as frames
//!   beside the cover (they load only then), each a whole step to the right.
//! - Moving across it shows the picture under the pointer (the box split into one zone per picture
//!   after the cover, `zoneOf`), the frames sliding a step at a time; the pill's dot for it widens.
//! - Leaving goes back to the cover.
//!
//! The other pictures ride in the script's data, keyed by the card's product link, drawn by
//! `card::picture` with `__S__` where the cover's `sizes` goes (the script copies it in).
use super::card::{picture, strip};
use super::CardProduct;
use serde_json::{Map, Value as Json};

/// The strip script with its pictures, when a block in these trees draws a strip and a card has
/// more than one picture; empty otherwise.
pub fn script_body(groups: &[&[Json]], cards: &[&CardProduct]) -> String {
    let strip_on = groups.iter().flat_map(|g| g.iter()).any(|i| i.to_string().contains("\"scrubLook\":\"strip\""));
    if !strip_on {
        return String::new();
    }
    let mut data = Map::new();
    for p in cards {
        if p.images.len() < 2 || p.handle.is_empty() {
            continue;
        }
        let frames: Vec<Json> = p.images[1..].iter().map(|img| Json::String(picture(img, "", "__S__", true, false))).collect();
        data.insert(format!("/products/{}", p.handle), Json::Array(frames));
    }
    if data.is_empty() {
        return String::new();
    }
    let data = Json::Object(data).to_string().replace('<', "\\u003c");
    let classes = serde_json::json!({ "on": strip::DOT_ON, "off": strip::DOT }).to_string();
    format!("({})({data},{classes});", SCRIPT.trim().trim_end_matches(';'))
}

const SCRIPT: &str = r#"function (D, C) {
  var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); };
  var touch = function (e) { return e.pointerType === 'touch'; };
  document.querySelectorAll('a[data-card-media]').forEach(function (a) {
    var cover = a.querySelector(':scope>span[style*="translate3d"]');
    var rest = D[a.getAttribute('href')];
    if (!cover || !rest || !rest.length || a.dataset.stripOn) return;
    a.dataset.stripOn = '1';
    var pill = a.querySelector(':scope>span[aria-hidden="true"]');
    var dots = pill ? Array.prototype.slice.call(pill.children) : [];
    var frames = [cover], index = 0, entered = false;
    var show = function () {
      frames.forEach(function (f, i) { f.style.transform = 'translate3d(' + (i - index) * 100 + '%, 0, 0)'; });
      dots.forEach(function (d, i) { d.className = i + 1 === index ? C.on : C.off; });
    };
    a.addEventListener('pointerenter', function (e) {
      if (touch(e) || entered) return;
      entered = true;
      var img = cover.querySelector('img');
      var sizes = esc((img && img.getAttribute('sizes')) || '');
      rest.forEach(function (html, i) {
        var s = document.createElement('span');
        s.className = cover.className;
        s.style.transform = 'translate3d(' + (i + 1) * 100 + '%, 0, 0)';
        s.innerHTML = html.split('__S__').join(sizes);
        a.insertBefore(s, pill);
        frames.push(s);
      });
    });
    a.addEventListener('pointermove', function (e) {
      if (touch(e) || !entered) return;
      var box = a.getBoundingClientRect(), zones = frames.length - 1;
      var share = box.width > 0 ? (e.clientX - box.left) / box.width : 0;
      var next = 1 + Math.min(zones - 1, Math.max(0, Math.floor(share * zones)));
      if (next !== index) { index = next; show(); }
    });
    a.addEventListener('pointerleave', function () {
      if (index !== 0) { index = 0; show(); }
    });
  });
}"#;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pages::render::blocks::Media;
    use serde_json::json;

    fn card(handle: &str, pictures: usize) -> CardProduct {
        CardProduct {
            handle: handle.into(),
            images: (0..pictures).map(|i| Media { url: format!("https://cdn.test/{handle}-{i}.jpg"), ..Default::default() }).collect(),
            ..Default::default()
        }
    }

    fn strip_tree() -> Vec<Json> {
        vec![json!({"type":"BlocksCardImage","props":{"scrub":true,"pictures":4,"scrubLook":"strip"}})]
    }

    #[test]
    fn nothing_without_a_strip() {
        let tree = vec![json!({"type":"BlocksCardImage","props":{"scrub":true,"scrubLook":"dots"}})];
        let a = card("a", 3);
        assert_eq!(script_body(&[&tree], &[&a]), "");
    }

    #[test]
    fn nothing_when_no_card_has_a_second_picture() {
        let tree = strip_tree();
        let a = card("a", 1);
        assert_eq!(script_body(&[&tree], &[&a]), "");
    }

    #[test]
    fn carries_the_other_pictures_by_product_link() {
        let tree = strip_tree();
        let (a, b) = (card("a", 3), card("b", 1));
        let out = script_body(&[&tree], &[&a, &b]);
        assert!(out.starts_with("(function (D, C) {"), "{out}");
        assert!(out.contains("\"/products/a\":["), "{out}");
        assert!(!out.contains("/products/b"), "{out}");
        assert!(out.contains("https://cdn.test/a-1.jpg") && out.contains("https://cdn.test/a-2.jpg"), "{out}");
        // The cover stays in the markup only; no raw `<` in the inline data.
        assert!(!out.contains("a-0.jpg"), "{out}");
        assert!(!out.split("})(").nth(1).unwrap_or("").contains('<'), "{out}");
        assert!(out.contains(strip::DOT_ON), "{out}");
        assert!(out.trim_end().ends_with(");"), "{out}");
    }
}

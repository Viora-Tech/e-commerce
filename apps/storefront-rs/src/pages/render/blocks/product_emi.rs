//! The EMI & offers app's strip in the Blocks buy box (`KitProductEmi` over the storefront's
//! `EmiOffers`: `emiOfferFor` + `dealItems` + `EmiOffersBlock` / `EmiOfferCards`), as React's
//! server render writes it: the banner, the card EMI line, the offers line, the merchant's line,
//! "Secured by Razorpay" and the closed sheet (`<dialog class="emi-sheet">`, empty until opened).
//!
//! The plain buy box's writer (`main_product::emi::cards`) draws the same cards with the plain
//! page's hooks; React's markup differs from it only in those hooks (`data-emi-amount`,
//! `data-emi-open`, `data-emi-close`), the `<!-- -->` between two text nodes and the mark's
//! gradient id (`useId`). `react` turns one into the other (checked on all 119 plain EMI cases,
//! `testdata/product_emi_cases.json`). The script swaps the plain cards (with the hooks) in for
//! the picked variant, so the plain page's sheet script (`EMI_ISLAND`) opens the sheet, lists the
//! plans and offers and checks out with the picked plan (`SCRIPT` below gives it what it reads).

use crate::pages::render::main_product::emi::{self, Emi};
use regex::Regex;
use std::sync::OnceLock;

/// `KitProductEmi`'s box (`-mt-5!`: the strip brings its own space above).
pub const WRAP: &str = "-mt-5! w-full empty:hidden";

/// The mark's gradient id on the server (React's `useId`, `_R_…_`).
const FACE: &str = "_R_emi_";

fn re(cell: &'static OnceLock<Regex>, src: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(src).unwrap())
}

/// The plain cards as React writes them.
pub fn react(plain: &str) -> String {
    static AMOUNT: OnceLock<Regex> = OnceLock::new();
    static OPEN: OnceLock<Regex> = OnceLock::new();
    static MONTH: OnceLock<Regex> = OnceLock::new();
    let h = re(&AMOUNT, r#" data-emi-amount="\d+""#).replace_all(plain, "");
    let h = re(&OPEN, r#" data-emi-open="\w+""#).replace_all(&h, "");
    let h = h.replace(" data-emi-close", "");
    let h = re(&MONTH, r"<strong>([^<]*)/month</strong>").replace_all(&h, "<strong>$1<!-- -->/month</strong>");
    h.replace("Card EMI from <strong>", "Card EMI from<!-- --> <strong>").replace("wc-emi-face", FACE)
}

/// The strip for a price, as the plain page writes it ('' below the app's minimum).
pub fn plain(e: &Emi, price: i64) -> String {
    emi::cards(e, price)
}

/// `KitProductEmi` for a variant's price (None: no price, React draws nothing).
pub fn block(e: &Emi, price: Option<i64>) -> Option<String> {
    price.map(|p| format!("<div class=\"{WRAP}\">{}</div>", react(&plain(e, p))))
}

/// The sheet's data as the plain page's script reads it (`<script data-emi-data>`'s JSON).
pub fn data_json(e: &Emi) -> String {
    let tag = emi::data_script(e);
    let start = tag.find('>').map_or(0, |i| i + 1);
    let end = tag.rfind("</script>").unwrap_or(tag.len());
    tag[start..end].to_string()
}

/// Spliced into the buy box's script (product_script.rs, inside its function): gives the plain
/// sheet script what it reads — the box (`data-wc-product-box` on the section), its data
/// (`[data-emi-data]`), the picked variant's plain cards with their hooks, and `box.wcEmi`:
/// why "Buy with EMI" is off (`emiBuyBlock`), and the buy itself, as `KitProductEmi`'s
/// `handleBuy`: the picked tier when Quantity breaks has one (`break-buy-now` with `pay`), else
/// this variant alone (`POST /theme-actions/buy-now` with `{ id, quantity, pay }`).
pub const SCRIPT: &str = r#"
  if (D.emi) {
    root.setAttribute('data-wc-product-box', '');
    var emiData = document.createElement('script');
    emiData.type = 'application/json';
    emiData.setAttribute('data-emi-data', '');
    emiData.textContent = D.emi;
    root.appendChild(emiData);
    root.wcEmi = {
      blocked: function () {
        if (D.ns) return 'Not available in your country';
        if (D.launch) return 'Not out yet';
        return picked && !picked.a ? 'Sold out' : null;
      },
      buy: function (pay) {
        if (qb && qb.active()) return qb.buy(pay);
        return post('/theme-actions/buy-now', { id: picked.id, quantity: quantity(), pay: pay }).then(function (r) { return r.json(); }).then(function (b) {
          return b && b.href ? b : { error: (b && (b.description || b.error)) || '' };
        });
      }
    };
  }
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value as Json;

    /// React's strip (EmiOffers) for every plain EMI case: the same bytes, ids as one.
    #[test]
    fn matches_react_strips() {
        let path = format!("{}/src/pages/render/blocks/testdata/product_emi_cases.json", env!("CARGO_MANIFEST_DIR"));
        let cases: Json = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let id = Regex::new(r"_R_[0-9a-z]+_").unwrap();
        let preload = Regex::new(r#"<link rel="preload"[^>]*/>"#).unwrap();
        let mut bad = vec![];
        for c in cases.as_array().unwrap() {
            let e = emi::from_json(&c["emi"]);
            let got = react(&plain(&e, c["price"].as_i64().unwrap()));
            let want = preload.replace_all(c["html"].as_str().unwrap(), "");
            if id.replace_all(&got, "ID") != id.replace_all(&want, "ID") {
                bad.push(format!("{} @ {}\n got: {got}\nwant: {want}", c["name"], c["price"]));
            }
        }
        assert!(bad.is_empty(), "{} of {} differ:\n{}", bad.len(), cases.as_array().unwrap().len(), bad.join("\n\n"));
    }
}

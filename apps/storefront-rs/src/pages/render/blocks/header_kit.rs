//! The kit's pieces around every page (sections/blocks-kit-chrome.tsx): the menu button
//! (`KitDropdown`, kit-dropdown.tsx), its rows (`KitMenuRow`, kit-menu-row.tsx, with
//! `KitThemeRow` for the light and dark switch) and the country picker (`KitMarketPicker`,
//! kit-market-picker.tsx). Server markup; closing on a click outside, Escape and after a choice is
//! the page script's.
use super::header::{blocks_icon, float, header_button, icon};
use super::html::{attr, bk, esc, num, s, safe_href};
use super::{slot, Cx, Props};
use serde_json::{json, Value as Json};

const DROPDOWN_ROW: &str = "m-0! flex min-h-[2.625rem] w-full cursor-pointer items-center gap-3 rounded-[0.625rem]! border-0! bg-transparent! px-3! py-0! text-start text-sm! leading-normal! font-medium! text-(--foreground)! no-underline! hover:bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)]!";
const DROPDOWN_GLYPH: &str = "inline-flex shrink-0 text-(--muted-foreground)";
const DROPDOWN_LINE: &str = "mx-1! my-1.5! h-px bg-(--border)";
const DROPDOWN_COUNT: &str = "ms-auto! min-w-[1.375rem] rounded-full bg-(--primary) px-1.5 py-1.5 text-center text-[0.6875rem] leading-none font-bold text-(--primary-foreground) tabular-nums";
const DROPDOWN_DOT: &str = "absolute top-2 right-2 size-2 overflow-hidden rounded-full bg-(--primary) text-[0rem] shadow-[0_0_0_0.125rem_var(--background)]";
const ON_DARK: &str = "hidden items-center gap-3 [:root[data-theme=dark]_&]:flex [@media(prefers-color-scheme:dark){:root:not([data-theme])_&}]:flex";
const ON_LIGHT: &str = "flex items-center gap-3 [:root[data-theme=dark]_&]:hidden [@media(prefers-color-scheme:dark){:root:not([data-theme])_&}]:hidden";

fn dropdown_panel() -> String {
    format!("absolute top-[calc(100%+0.75rem)] z-40 grid gap-0.5 rounded-2xl border border-solid border-[color-mix(in_srgb,var(--foreground)_8%,transparent)] bg-(--background) p-2 shadow-[0_1.125rem_3rem_rgb(15_12_28/16%),0_0.125rem_0.375rem_rgb(15_12_28/6%)] motion-safe:animate-[bk-drop-in_180ms_cubic-bezier(0.2,0.8,0.2,1)] {}", float::dropdown())
}

/// KitDropdown's `defaultProps`: two rows (Account, Search).
pub(super) fn dropdown_defaults() -> Json {
    let row = |label: &str, icon: &str, link: &str| json!({ "type": "KitMenuRow", "props": { "label": label, "icon": icon, "kind": "link", "link": link, "line": false } });
    json!({ "content": [row("Account", "user", "/account"), row("Search", "search", "/search")], "label": "Menu", "width": 264, "side": "right" })
}

/// `Number(v)` for what a number field holds.
fn js_number(v: Option<&Json>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Json::Null) => 0.0,
        Some(Json::Number(x)) => x.as_f64().unwrap_or(f64::NAN),
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::String(t)) => {
            let t = t.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse().unwrap_or(f64::NAN)
            }
        }
        Some(_) => f64::NAN,
    }
}

pub(super) fn dropdown(p: &Props, cx: Cx<'_>, out: &mut String) {
    let label = match p.get("label") {
        Some(Json::String(t)) if !t.is_empty() => t.clone(),
        None | Some(Json::Null) | Some(Json::String(_)) | Some(Json::Bool(false)) => "Menu".to_string(),
        Some(Json::Number(x)) if x.as_f64() != Some(0.0) => num(x.as_f64().unwrap_or(0.0)),
        Some(Json::Number(_)) => "Menu".to_string(),
        Some(_) => {
            cx.skip("KitDropdown:label");
            return;
        }
    };
    let w = js_number(p.get("width"));
    let w = if w == 0.0 || w.is_nan() { 264.0 } else { w };
    let width = w.min(480.0).max(160.0) / 16.0;
    let side = if s(p, "side") == Some("left") { "left-0" } else { "right-0" };
    out.push_str(&format!(
        "<details{} class=\"group/drop relative shrink-0\"><summary aria-label=\"{}\" class=\"{}\">{}<span data-wishlist-count=\"\" hidden=\"\" aria-hidden=\"true\" class=\"{}\"></span></summary>",
        attr("data-block-id", s(p, "id")),
        esc(&label),
        esc(&format!("{} group-open/drop:bg-(--foreground)! group-open/drop:text-(--background)!", header_button())),
        icon("menu", 18),
        esc(DROPDOWN_DOT)
    ));
    out.push_str(&format!("<div class=\"{}\" style=\"width:{}rem\">", esc(&format!("{} {side}", dropdown_panel())), num(width)));
    slot(p.get("content"), "div", Some("grid gap-0.5"), None, cx, out);
    out.push_str("</div></details>");
}

pub(super) fn menu_row(p: &Props, cx: Cx<'_>, out: &mut String) {
    let row = esc(&format!("{DROPDOWN_ROW} {}", bk::FOCUS));
    out.push_str(&format!("<div{}>", attr("data-block-id", s(p, "id"))));
    if super::html::truthy(p, "line") {
        out.push_str(&format!("<div aria-hidden=\"true\" class=\"{}\"></div>", esc(DROPDOWN_LINE)));
    }
    let kind = s(p, "kind");
    if kind == Some("theme") {
        out.push_str(&format!(
            "<button type=\"button\" data-theme-toggle=\"\" class=\"{row}\"><span class=\"{}\"><span class=\"{g}\">{}</span>Dark mode</span><span class=\"{}\"><span class=\"{g}\">{}</span>Light mode</span></button>",
            esc(ON_LIGHT),
            icon("moon", 18),
            esc(ON_DARK),
            icon("sun", 18),
            g = DROPDOWN_GLYPH
        ));
    } else {
        let (Some(label), Some(link), Some(ic)) = (str_prop(p, "label"), str_prop(p, "link"), str_prop(p, "icon")) else {
            cx.skip("KitMenuRow:props");
            out.push_str("</div>");
            return;
        };
        out.push_str(&format!("<a href=\"{}\" class=\"{row}\">", esc(&safe_href(link).unwrap_or_else(|| "#".into()))));
        if !ic.is_empty() {
            out.push_str(&format!(
                "<span class=\"{}\">{}</span>",
                esc(&format!("{DROPDOWN_GLYPH} [&>svg]:size-[1.125rem] [&>svg]:text-inherit")),
                blocks_icon(ic, "size-5")
            ));
        }
        out.push_str(&format!("<span>{}</span>", esc(label)));
        if kind == Some("wishlist") {
            out.push_str(&format!("<span data-wishlist-count=\"\" hidden=\"\" class=\"{}\"></span>", esc(DROPDOWN_COUNT)));
        }
        out.push_str("</a>");
    }
    out.push_str("</div>");
}

/// A string prop (missing reads as empty, as the block's defaults fill it).
fn str_prop<'a>(p: &'a Props, k: &str) -> Option<&'a str> {
    match p.get(k) {
        None | Some(Json::Null) => Some(""),
        Some(Json::String(t)) => Some(t.as_str()),
        Some(_) => None,
    }
}

mod picker {
    pub const ROOT: &str = "group/picker relative w-[13rem] max-w-full text-xs text-(--foreground)";
    pub const BUTTON: &str = "flex h-9 cursor-pointer list-none items-center gap-2 text-start rounded-(--radius) border border-solid border-(--border) bg-(--background) px-3 [&::-webkit-details-marker]:hidden hover:border-(--foreground) [&>svg]:shrink-0 motion-safe:[&>svg]:transition-transform group-open/picker:[&>svg]:rotate-180";
    pub const LIST: &str = "absolute left-0 z-20 m-0 flex max-h-[18rem] w-full min-w-max flex-col overflow-y-auto rounded-(--radius) border border-solid border-(--border) bg-(--background) p-1 shadow-[0_0.75rem_1.5rem_color-mix(in_srgb,var(--foreground)_14%,transparent)]";
    pub const UP: &str = "bottom-full mb-1";
    pub const DOWN: &str = "top-full mt-1";
    pub const ROW: &str = "m-0 min-h-9 cursor-pointer rounded-[0.375rem] border-0 bg-transparent px-2 text-start text-xs text-(--foreground) hover:bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] aria-[current=true]:font-bold";
}

pub(super) fn market_picker(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(m) = cx.page.chrome.and_then(|c| c.header.markets.as_ref()) else { return };
    if m.countries.len() <= 1 {
        return;
    }
    let current = m.countries.iter().find(|c| c.0 == m.current).unwrap_or(&m.countries[0]);
    out.push_str(&format!(
        "<details{} class=\"{}\"><summary aria-label=\"{}\" class=\"{}\"><span class=\"min-w-0 flex-1 truncate\">{}</span>{}</summary>",
        attr("data-block-id", s(p, "id")),
        esc(picker::ROOT),
        esc(&format!("Country and currency: {}", current.1)),
        esc(&format!("{} {}", picker::BUTTON, bk::FOCUS)),
        esc(&current.1),
        icon("chevron-down", 12)
    ));
    out.push_str(&format!(
        "<form class=\"{}\" action=\"/theme-actions/localization\" method=\"post\">",
        esc(&format!("{} {}", picker::LIST, if s(p, "opens") == Some("down") { picker::DOWN } else { picker::UP }))
    ));
    let row = esc(&format!("{} {}", picker::ROW, bk::FOCUS));
    for (code, label) in &m.countries {
        out.push_str(&format!(
            "<button type=\"submit\" value=\"{}\"{} class=\"{row}\" name=\"country_code\">{}</button>",
            esc(code),
            if code == &current.0 { " aria-current=\"true\"" } else { "" },
            esc(label)
        ));
    }
    out.push_str("</form></details>");
}

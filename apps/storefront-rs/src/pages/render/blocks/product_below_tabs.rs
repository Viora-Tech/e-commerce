//! The kit's Tabs (`KitTabs`, blocks-kit-tabs.tsx → kit-tabs.tsx + kit-tabs-controls.tsx) and
//! Tab (`KitTab`, kit-tab.tsx; a phone row: kit-tab-row.tsx), as the server draws them: the first
//! tab chosen (or none with "open first" off), every panel in the page. Its `resolveData` gives the
//! buttons their labels from the Tab blocks and, with "rows on a phone", tells each Tab whether it
//! starts open (`rowTabs`); both are worked out here from the saved tabs. On the product template
//! there is no later loader (`LATER_TEMPLATES` is home and page), so no `KitLater`.
use super::html::{bk, esc, join, num, s};
use super::product_below_parts::use_id;
use super::{draw, hidden, Cx, Props};
use serde_json::Value as Json;

const RULED: &str = "border-t border-solid border-(--border) pt-8";
const NO_EMPTY_TABS: &str = "[&:not(:has([role=tabpanel]>div>:not(:empty)))]:hidden [&:has([role=tabpanel]:nth-child(1)>div>:empty)_[role=tab]:nth-child(1)]:hidden [&:has([role=tabpanel]:nth-child(2)>div>:empty)_[role=tab]:nth-child(2)]:hidden [&:has([role=tabpanel]:nth-child(3)>div>:empty)_[role=tab]:nth-child(3)]:hidden [&:has([role=tabpanel]:nth-child(4)>div>:empty)_[role=tab]:nth-child(4)]:hidden [&:has([role=tabpanel]:nth-child(5)>div>:empty)_[role=tab]:nth-child(5)]:hidden";

const JOINED: &str = "shrink-0 rounded-[calc(var(--radius)*0.85)]! border-0! px-4! py-2! min-h-10! font-(family-name:--font-heading)! text-sm! leading-normal! font-medium! whitespace-nowrap active:scale-95";

fn shape(look: &str) -> &'static str {
    match look {
        "underline" => "border-b-2 px-1 pb-2",
        "outline" => "relative shrink-0 rounded-full! border! border-solid! px-6! py-3! font-(family-name:--font-heading)! text-sm! leading-normal! font-semibold! tracking-[0.01em]! whitespace-nowrap",
        "joined" | "ruled" => JOINED,
        _ => "rounded-full px-4 py-2",
    }
}

fn on(look: &str) -> &'static str {
    match look {
        "underline" => "border-(--foreground)! bg-transparent! text-(--foreground)!",
        "outline" => "border-(--foreground)! bg-(--foreground)! text-(--background)!",
        "joined" | "ruled" => "bg-(--foreground)! text-(--background)!",
        _ => "border-0! bg-(--primary)! text-(--primary-foreground)!",
    }
}

fn off(look: &str) -> &'static str {
    match look {
        "underline" => "border-transparent! bg-transparent! text-(--muted-foreground)!",
        "joined" => "bg-transparent! text-(--foreground)!",
        "ruled" => "bg-transparent! text-(--muted-foreground)! hover:text-(--foreground)!",
        "outline" => "border-(--border)! bg-transparent! text-(--foreground)! hover:border-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)!",
        _ => "border-0! bg-(--muted)! text-(--foreground)!",
    }
}

const ROW_WRAP: &str = "flex flex-wrap gap-2";
const ROW_JOINED: &str = "inline-flex w-max gap-0.5 rounded-[calc(var(--radius)+0.125rem)] border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) bg-(--muted) p-1";
const ROW_LINE: &str = "flex gap-2 py-1 max-md:justify-start! max-md:overflow-x-auto max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden";
const BAR: &str = "py-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden data-[align=center]:text-center";
const BAR_RULED: &str = "border-b border-solid border-(--border) pt-0! pb-4!";
const BESIDE: &str = "lg:absolute lg:right-0 lg:bottom-[calc(100%+2.0625rem)] lg:max-w-[70%]";

/// A gap setting: the default draws no style; a number its rem; None for what this port skips.
fn gap_style(p: &Props, default: f64) -> Option<String> {
    match p.get("gap") {
        None => Some(String::new()),
        Some(Json::Number(x)) => {
            let g = x.as_f64().unwrap_or(default);
            Some(if g == default { String::new() } else { format!(" style=\"gap:{}rem\"", num(g / 16.0)) })
        }
        Some(_) => None,
    }
}

/// A yes/no setting with a default for `undefined` (React's default parameter).
fn flag(p: &Props, k: &str, default: bool) -> Option<bool> {
    match p.get(k) {
        None => Some(default),
        Some(Json::Bool(b)) => Some(*b),
        Some(_) => None,
    }
}

pub(super) fn kit_tabs(p: &Props, cx: Cx<'_>, out: &mut String) {
    let (Some(beside), Some(enter_ok), Some(open_first), Some(gap)) = (flag(p, "beside", false), flag(p, "enter", false), flag(p, "openFirst", true), gap_style(p, 24.0)) else {
        cx.skip("KitTabs:setting");
        return;
    };
    let _ = enter_ok;
    // `rowTabs` reads `props.rows === true`.
    let rows = p.get("rows") == Some(&Json::Bool(true));
    let look = s(p, "look").unwrap_or("");
    let alignment = s(p, "alignment");
    let tabs: Vec<Json> = p.get("content").and_then(Json::as_array).cloned().unwrap_or_default();
    // `labels`: every Tab block's label (a hidden one too), else "Tab n".
    let labels: Vec<String> = tabs
        .iter()
        .enumerate()
        .map(|(i, c)| match c.pointer("/props/label") {
            Some(Json::String(l)) if !l.is_empty() => l.clone(),
            _ => format!("Tab {}", i + 1),
        })
        .collect();
    let class = join(&["flex flex-col gap-6", if beside { "relative" } else { "" }, if look == "ruled" { RULED } else { "" }, if rows { NO_EMPTY_TABS } else { "" }]);
    out.push_str(&format!("<div{} class=\"{}\"{gap}>", super::html::attr("data-block-id", s(p, "id")), esc(&class)));
    // The buttons.
    let active: i64 = if open_first { 0 } else { -1 };
    if labels.len() < 2 {
        out.push_str("<div hidden=\"\"></div>");
    } else {
        let bar = look == "joined" || look == "ruled";
        let row = join(&[
            if bar {
                ROW_JOINED
            } else if look == "outline" {
                ROW_LINE
            } else {
                ROW_WRAP
            },
            if alignment == Some("center") { "justify-center" } else { "justify-start" },
            if beside && !bar { BESIDE } else { "" },
        ]);
        let mut list = format!("<div role=\"tablist\" class=\"{}\">", esc(&row));
        for (i, label) in labels.iter().enumerate() {
            let i = i as i64;
            let cls = join(&[shape(look), "cursor-pointer font-(family-name:--font-heading) text-sm transition-colors", bk::FOCUS, if i == active { on(look) } else { off(look) }]);
            list.push_str(&format!(
                "<button type=\"button\" role=\"tab\" aria-selected=\"{}\" tabindex=\"{}\" class=\"{}\">{}</button>",
                i == active,
                if i == active.max(0) { "0" } else { "-1" },
                esc(&cls),
                esc(label)
            ));
        }
        list.push_str("</div>");
        if bar {
            let bar_class = join(&[BAR, if beside { BESIDE } else { "" }, if look == "ruled" { BAR_RULED } else { "" }, if rows { "max-[46.8125rem]:hidden" } else { "" }]);
            out.push_str(&format!("<div data-tabs-bar=\"\"{} class=\"{}\">{list}</div>", super::html::attr("data-align", alignment), esc(&bar_class)));
        } else {
            out.push_str(&list);
        }
    }
    // The panels.
    let panels = join(&["flex flex-col", if rows { "" } else if open_first { "[&>*:not(:first-child)]:hidden" } else { "[&>*]:hidden" }]);
    out.push_str(&format!("<div class=\"{}\">", esc(&panels)));
    // The home and plain pages load the other tabs that hold products later (`laterFrom(1)`).
    let later = super::home::loads_later(cx);
    for (i, tab) in tabs.iter().enumerate() {
        if hidden(tab) {
            continue;
        }
        if let Some(id) = tab.pointer("/props/id").and_then(Json::as_str).filter(|_| later && i >= 1 && super::home::holds_products(tab, cx)) {
            super::home::later_place(cx, id, out);
            continue;
        }
        let mut tab = tab.clone();
        if let Some(props) = tab.get_mut("props").and_then(Json::as_object_mut) {
            props.remove("row");
            if rows {
                props.insert("row".into(), Json::String(if i == 0 { "open" } else { "closed" }.into()));
            }
        }
        draw(&tab, cx, out);
    }
    out.push_str("</div>");
    if later {
        out.push_str("<span hidden=\"\"></span>");
    }
    out.push_str("</div>");
}

const TAB_ROW: &str = "group/tab max-[46.8125rem]:not-first:border-t max-[46.8125rem]:not-first:border-solid max-[46.8125rem]:not-first:border-(--border) has-[>div>div:empty]:hidden! min-[46.875rem]:not-data-active:hidden";
const ROW_BUTTON: &str = "flex w-full cursor-pointer items-center justify-between gap-4 border-0! bg-transparent! min-h-12! py-4! text-start font-(family-name:--font-heading)! text-sm! leading-[1.1]! font-medium! tracking-[0.01em]! text-(--foreground)! uppercase!";
const CHEVRON: &str = "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" class=\"size-4 shrink-0 fill-none stroke-(--muted-foreground) stroke-2 transition-transform group-data-open/tab:rotate-180 group-data-open/tab:stroke-(--primary)\"><path d=\"m6 9 6 6 6-6\"></path></svg>";
const ROW_BODY: &str = "contents max-[46.8125rem]:[&>*]:pb-6 max-[46.8125rem]:not-group-data-open/tab:hidden";

pub(super) fn kit_tab(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(gap) = gap_style(p, 16.0) else {
        cx.skip("KitTab:gap");
        return;
    };
    let label = match p.get("label") {
        Some(Json::String(l)) => l.as_str(),
        None | Some(Json::Null) => "Tab 1",
        Some(_) => {
            cx.skip("KitTab:label");
            return;
        }
    };
    let id = s(p, "id");
    let mut body = format!("<div class=\"flex flex-col gap-4\"{gap}>");
    super::children(p.get("content"), cx, &mut body);
    body.push_str("</div>");
    match s(p, "row").filter(|r| !r.is_empty()) {
        Some(row) => {
            let first = row == "open";
            let body_id = use_id(&[id.unwrap_or("tab")]);
            out.push_str(&format!(
                "<div{}{} role=\"tabpanel\" aria-label=\"{}\" class=\"{}\"><h2 class=\"m-0! min-[46.875rem]:hidden\"><button type=\"button\" aria-expanded=\"{first}\" aria-controls=\"{body_id}\" class=\"{}\">{}{CHEVRON}</button></h2><div id=\"{body_id}\" class=\"{}\">{body}</div></div>",
                super::html::attr("data-block-id", id),
                if first { " data-active=\"\" data-open=\"\"" } else { "" },
                esc(label),
                esc(TAB_ROW),
                esc(&format!("{ROW_BUTTON} {}", bk::FOCUS)),
                esc(label),
                esc(ROW_BODY)
            ));
        }
        None => {
            out.push_str(&format!("<div{} role=\"tabpanel\" aria-label=\"{}\">{body}</div>", super::html::attr("data-block-id", id), esc(label)));
        }
    }
}

//! The Blocks kit's page blocks that the theme's extra pages use: Accordion and its rows
//! (`sections/blocks-kit-accordion.tsx`, FAQ), Timeline (`sections/kit-added/pages.tsx` over
//! `content-page/kit-timeline*.tsx`, Roadmap and About), Form and Form field
//! (`sections/blocks-kit-frames.tsx` over `kit-form*.tsx`, Contact) and Stat
//! (`sections/blocks-kit-social.tsx` over `kit-stat.tsx`). What their client parts do in the
//! browser (one open row, the form's thanks line, the stat counting up) is `script_body`.
use super::html::{attr, bk, button, esc, join, s, safe_href};
use super::{slot, Cx, Props, Writer};
use crate::pages::render::main_product::html::icon;
use crate::pages::render::main_product::sanitize::richtext_html;
use crate::pages::render::own::picture;
use serde_json::{json, Value as Json};

pub fn writer(kind: &str) -> Option<Writer> {
    if kind == "BlocksCollectionCard" {
        let defaults = || super::block_defaults(json!({ "collectionHandle": "", "fallback": 0, "ratio": "portrait", "textPosition": "below", "showCount": true }), &["text"], true);
        return Some(Writer { defaults, own: false, render });
    }
    let defaults: fn() -> Json = match kind {
        "KitAccordion" => || {
            // Its two starting rows are only the editor's: on the shop `resolveAllData` fills a
            // slot that was never saved with an empty list before the defaults are merged.
            json!({ "content": [] })
        },
        "KitAccordionItem" => || json!({ "title": ROW, "open": false, "content": [] }),
        "KitTimeline" => || json!({ "entries": default_entries(), "note": "", "layout": "line" }),
        "KitForm" => || {
            json!({
                // As the accordion's rows: never drawn on the shop.
                "content": [],
                "button": SEND,
                "thanks": "Thanks, we got your message and will reply soon.",
                "error": "That did not send. Check the email or phone and try again.",
            })
        },
        "KitFormField" => || json!({ "label": FIELD, "kind": "email", "input": "text", "options": "", "placeholder": "", "required": true }),
        "KitStat" => || json!({ "value": "12k", "label": "Happy players", "size": "large", "alignment": "center" }),
        _ => return None,
    };
    Some(Writer { defaults, own: true, render })
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "KitAccordion" => accordion(p, cx, out),
        "KitAccordionItem" => accordion_item(p, cx, out),
        "KitTimeline" => timeline(p, cx, out),
        "KitForm" => form(p, cx, out),
        "KitFormField" => form_field(p, cx, out),
        "KitStat" => stat(p, out),
        "BlocksCollectionCard" => collection_card(p, cx, out),
        _ => cx.skip(kind),
    }
}

const ROW: &str = "A question or a heading";
const FIELD: &str = "Your email";
const SEND: &str = "Send";

/// `str`: a string prop trimmed, else empty.
fn st(v: Option<&Json>) -> String {
    v.and_then(Json::as_str).map(|t| t.trim().to_string()).unwrap_or_default()
}

// ---- Accordion ----

const NUMBERED: &str = "flex flex-col border-0 border-t-[length:var(--border-width,0.0625rem)] border-solid border-(--border) [counter-reset:acc] [&>*]:border-0 [&>*]:border-b-[length:var(--border-width,0.0625rem)] [&>*]:border-solid [&>*]:border-(--border) [&>*]:[counter-increment:acc] [&>*]:[--acc-plus:none] [&>*]:[--acc-round:block] [&_summary]:min-h-15 [&_summary]:justify-start! [&_summary]:text-base [&_summary]:leading-[1.2] [&_summary]:font-medium [&_summary]:before:w-7 [&_summary]:before:shrink-0 [&_summary]:before:text-xs [&_summary]:before:font-semibold [&_summary]:before:tracking-[0.06em] [&_summary]:before:text-(--muted-foreground) [&_summary]:before:content-[counter(acc,decimal-leading-zero)] [&>[open]>summary]:before:text-(--primary) [&_summary~*]:px-11 [&_summary~*]:pb-6";
const ROUND: &str = "relative ms-auto! size-7 shrink-0 rounded-full border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) text-(--muted-foreground) [display:var(--acc-round,none)] group-open/acc:border-(--primary) group-open/acc:bg-(--primary) group-open/acc:text-(--background) before:absolute before:top-1/2 before:left-1/2 before:h-0.5 before:w-3 before:-translate-1/2 before:rounded-full before:bg-current before:content-[''] after:absolute after:top-1/2 after:left-1/2 after:h-3 after:w-0.5 after:-translate-1/2 after:rounded-full after:bg-current after:content-[''] group-open/acc:after:scale-y-0 motion-safe:transition-colors motion-safe:after:transition-transform motion-safe:after:duration-300";

/// `withFirstOpen` as `resolveAllData` runs it on the shop (no data before it, so a field counts
/// as changed when it is saved at all): "Open the first item" on opens the first row; saved off,
/// it shuts it; never saved, the rows stay as saved.
fn first_open(p: &Props) -> Option<Json> {
    let rows = p.get("content").and_then(Json::as_array)?;
    let first = rows.first()?;
    let open = p.get("openFirst") == Some(&Json::Bool(true));
    let changed = p.contains_key("openFirst");
    let is_open = first.pointer("/props/open") == Some(&Json::Bool(true));
    if is_open == open || !(open || changed) {
        return None;
    }
    let mut rows = rows.clone();
    if let Some(props) = rows[0].get_mut("props").and_then(Json::as_object_mut) {
        props.insert("open".into(), Json::Bool(open));
    } else if let Some(o) = rows[0].as_object_mut() {
        o.insert("props".into(), json!({ "open": open }));
    }
    Some(Json::Array(rows))
}

fn accordion(p: &Props, cx: Cx<'_>, out: &mut String) {
    let content = first_open(p);
    let content = content.as_ref().or_else(|| p.get("content"));
    let class = if s(p, "look") == Some("numbered") {
        NUMBERED.to_string()
    } else {
        let chevron = if s(p, "icon") == Some("chevron") { " [&>*]:[--acc-plus:none] [&>*]:[--acc-chevron:inline-flex]" } else { "" };
        format!("flex flex-col divide-y divide-(--border) border-y border-(--border){chevron}")
    };
    out.push_str(&format!("<div{} data-kit-accordion=\"\">", attr("data-block-id", s(p, "id"))));
    slot(content, "div", Some(&class), None, cx, out);
    out.push_str("</div>");
}

fn accordion_item(p: &Props, cx: Cx<'_>, out: &mut String) {
    let open = p.get("open") == Some(&Json::Bool(true));
    out.push_str(&format!(
        "<details{}{} class=\"group/acc\"><summary class=\"{}\"><span>{}</span><span class=\"[display:var(--acc-plus,block)] transition-transform group-open/acc:rotate-45\">{}</span><span class=\"[display:var(--acc-chevron,none)] transition-transform group-open/acc:rotate-180\">{}</span><span aria-hidden=\"true\" class=\"{}\"></span></summary>",
        attr("data-block-id", s(p, "id")),
        if open { " open=\"\"" } else { "" },
        esc(&format!("flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-(family-name:--font-heading) text-(--foreground) [&::-webkit-details-marker]:hidden {}", bk::FOCUS)),
        esc(s(p, "title").unwrap_or("")),
        icon("plus", 18),
        icon("chevron-down", 18),
        esc(ROUND)
    ));
    slot(p.get("content"), "div", Some(&format!("flex flex-col gap-3 pb-4 {}", bk::BODY)), None, cx, out);
    out.push_str("</details>");
}

// ---- Timeline ----

const CHIP: &str = "inline-flex h-[1.375rem] w-fit items-center gap-1 rounded-full px-2 text-[0.6875rem] leading-none font-semibold tracking-[0.04em] uppercase";
const LINE: &str = "border-[length:var(--border-width,0.0625rem)] border-solid border-(--border)";
const RING: &str = "outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)";
const DOT: &str = "size-1.5 rounded-full bg-current motion-safe:animate-pulse";
const T_TEXT: &str = "max-w-full wrap-anywhere text-base leading-[1.7] text-(--muted-foreground) [&_a]:text-(--primary)! [&_p]:m-0! [&_p+p]:mt-4!";
const T_PICTURE: &str = "mt-4! h-auto! w-full! rounded-(--radius)";
const T_NOTE: &str = "m-0! mt-10! w-full max-w-[57.5rem] border-0 border-t-[length:var(--border-width,0.0625rem)] border-solid border-(--border) pt-4 text-xs leading-normal text-(--muted-foreground)";
const QUIET: &str = "text-(--muted-foreground)!";
const CARDS_LIST: &str = "m-0! grid w-full list-none grid-cols-1 gap-3 p-0 min-[61.875rem]:grid-cols-3";
const CARDS_WHEN: &str = "m-0! max-w-full wrap-anywhere text-[clamp(2.5rem,1.6rem+2.6vw,4.5rem)] leading-none font-bold tracking-[-0.04em] text-(--primary)";
const CARDS_TITLE: &str = "m-0! mb-2! max-w-full wrap-anywhere text-[1.375rem]! leading-[1.2]! font-bold! tracking-[-0.02em]! normal-case!";
const L_LIST: &str = "m-0! flex w-full max-w-[57.5rem] list-none flex-col p-0";
const L_ITEM: &str = "group/entry relative grid grid-cols-[2.25rem_minmax(0,1fr)] pb-10 last:pb-0 md:grid-cols-[12.5rem_3rem_minmax(0,1fr)] md:pb-12";
const L_AGAIN: &str = "-mt-6!";
const L_WHEN: &str = "col-start-2 m-0! wrap-anywhere mb-3! text-[1.375rem] leading-none font-bold tracking-[0.02em] uppercase md:sticky md:top-24 md:col-start-1 md:row-start-1 md:mb-0! md:self-start md:text-end md:text-[1.625rem]";
const L_MARK: &str = "col-start-1 row-start-1 mt-0.5! inline-flex size-[1.125rem] items-center justify-center justify-self-center rounded-full border-2 border-solid md:col-start-2 md:mt-[0.1875rem]! md:size-[1.375rem]";
const L_THREAD: &str = "absolute top-[1.625rem] bottom-1.5 left-[1.0625rem] border-0 border-l-2 group-last/entry:hidden md:top-[1.9375rem] md:left-[13.9375rem]";
const L_CARD_NOW: &str = "border-[color-mix(in_srgb,var(--primary)_28%,var(--border))]! bg-[color-mix(in_srgb,var(--primary)_3%,var(--background))]!";
const L_TITLE: &str = "m-0! mb-2! max-w-full wrap-anywhere text-xl! leading-[1.2]! font-semibold! tracking-[-0.015em]! normal-case!";

fn chip(status: &str) -> String {
    match status {
        "done" => format!("{CHIP} bg-[color-mix(in_srgb,var(--color-success,#1f9254)_12%,transparent)] text-(--color-success,#1f9254)"),
        "now" => format!("{CHIP} bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] text-(--primary)"),
        _ => format!("{CHIP} border border-dashed border-[color-mix(in_srgb,var(--muted-foreground)_55%,transparent)] text-(--muted-foreground)"),
    }
}

fn mark_of(status: &str) -> &'static str {
    match status {
        "done" => "border-(--color-success,#1f9254) bg-(--color-success,#1f9254) text-(--background)",
        "now" => "border-(--primary) bg-(--background) text-(--primary) shadow-[0_0_0_0.25rem_color-mix(in_srgb,var(--primary)_16%,transparent)]",
        _ => "border-dashed border-(--border) bg-(--background)",
    }
}

fn thread_of(status: &str) -> &'static str {
    match status {
        "done" => "border-solid border-[color-mix(in_srgb,var(--color-success,#1f9254)_55%,var(--border))]",
        "now" => "border-solid border-(--border)",
        _ => "border-dashed border-(--border)",
    }
}

fn default_entries() -> Json {
    json!([
        { "when": "2024", "title": "We started", "text": "<p>What happened first.</p>", "status": "done" },
        { "when": "2025", "title": "We grew", "text": "<p>What changed.</p>", "status": "done" },
        { "when": "2026", "title": "What is next", "text": "<p>What you plan.</p>", "status": "now" },
    ])
}

struct Entry<'a> {
    when: String,
    title: String,
    text: Option<&'a Json>,
    status: &'static str,
    picture: Option<&'a Json>,
    link: Option<String>,
    link_label: String,
}

fn entry_of(row: &Json) -> Entry<'_> {
    let status = match row.get("status").and_then(Json::as_str) {
        Some("done") => "done",
        Some("now") => "now",
        _ => "planned",
    };
    Entry {
        when: st(row.get("when")),
        title: st(row.get("title")),
        text: row.get("text"),
        status,
        picture: row.get("picture"),
        link: row.get("link").and_then(Json::as_str).and_then(safe_href),
        link_label: st(row.get("linkLabel")),
    }
}

fn status_html(status: &str) -> String {
    let lead = match status {
        "done" => icon("check", 10),
        "now" => format!("<span aria-hidden=\"true\" class=\"{DOT}\"></span>"),
        _ => String::new(),
    };
    let label = match status {
        "done" => "Shipped",
        "now" => "In progress",
        _ => "Planned",
    };
    format!("<span class=\"{}\">{lead}{label}</span>", esc(&chip(status)))
}

/// `richtextNode` drawn: blank strings as they are, HTML through the allow-list in a `RichHtml`
/// div, nothing for anything else. `Err` for copy this port cannot match (Lexical JSON).
fn rich_node(v: Option<&Json>) -> Result<String, ()> {
    match v {
        Some(Json::String(t)) if t.trim().is_empty() => Ok(esc(t)),
        Some(Json::String(t)) => match richtext_html(t) {
            Some(h) if h.is_empty() => Ok(String::new()),
            Some(h) => Ok(format!("<div>{h}</div>")),
            None => Err(()),
        },
        None | Some(Json::Null) | Some(Json::Bool(_)) => Ok(String::new()),
        // `richtextNode` hands a number on as it is: React writes its text.
        Some(Json::Number(x)) => Ok(super::html::num(x.as_f64().unwrap_or(f64::NAN))),
        Some(_) => Err(()),
    }
}

fn words(e: &Entry, title_class: &str, cx: Cx<'_>) -> String {
    let quiet = if e.status == "done" { QUIET } else { "" };
    let mut out = String::new();
    if !e.title.is_empty() {
        out.push_str(&format!("<h3 class=\"{}\">{}</h3>", esc(&format!("{title_class} {quiet} wrap-anywhere")), esc(&e.title)));
    }
    let text = rich_node(e.text).unwrap_or_else(|_| {
        cx.skip("KitTimeline:text");
        String::new()
    });
    out.push_str(&format!("<div class=\"{}\">{text}</div>", esc(T_TEXT)));
    if let Some(url) = e.picture.and_then(|p| p.get("url")).and_then(Json::as_str).filter(|u| !u.is_empty()) {
        let pic = e.picture.unwrap();
        let alt = pic.get("alt").and_then(Json::as_str).unwrap_or("");
        let img = picture::Image { url, variants: pic.get("variants").and_then(Json::as_object), thumbhash: None, width: pic.get("width").and_then(Json::as_f64) };
        let o = picture::Opts { alt, class: Some(T_PICTURE), fill: true, eager: false, high: false, sizes: Some("(min-width: 80rem) 80rem, 100vw") };
        out.push_str(&super::content::react_picture(&img, &o));
    }
    if let (Some(href), false) = (&e.link, e.link_label.is_empty()) {
        let class = format!("mt-4! inline-flex w-fit items-center gap-2 border-0 border-b border-solid border-(--foreground) pb-0.5 text-sm text-(--foreground)! no-underline hover:border-(--primary) hover:text-(--primary)! {RING}");
        out.push_str(&format!("<a href=\"{}\" class=\"{}\">{}{}</a>", esc(href), esc(&class), esc(&e.link_label), icon("arrow", 14)));
    }
    out
}

fn timeline(p: &Props, cx: Cx<'_>, out: &mut String) {
    let rows: Vec<&Json> = p.get("entries").and_then(Json::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    if rows.is_empty() {
        return;
    }
    let entries: Vec<Entry> = rows.into_iter().map(entry_of).collect();
    out.push_str("<div data-slot=\"timeline\" class=\"w-full\">");
    if s(p, "layout") == Some("cards") {
        out.push_str(&format!("<ol class=\"{}\" aria-label=\"Timeline\">", esc(CARDS_LIST)));
        for e in &entries {
            let item = format!("flex min-w-0 flex-col items-start gap-3 rounded-[calc(var(--radius)*2)] bg-(--muted) bg-[radial-gradient(60%_120%_at_100%_0%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)] p-[clamp(1.25rem,2.2vw,2rem)] {LINE}");
            out.push_str(&format!("<li class=\"{}\">", esc(&item)));
            if !e.when.is_empty() {
                out.push_str(&format!("<p class=\"{}\">{}</p>", esc(CARDS_WHEN), esc(&e.when)));
            }
            out.push_str(&status_html(e.status));
            out.push_str(&format!("<div class=\"min-w-0\">{}</div></li>", words(e, CARDS_TITLE, cx)));
        }
    } else {
        out.push_str(&format!("<ol class=\"{}\" aria-label=\"Timeline\">", esc(L_LIST)));
        for (i, e) in entries.iter().enumerate() {
            let again = i > 0 && entries[i - 1].when == e.when;
            out.push_str(&format!("<li class=\"{}\">", esc(&format!("{L_ITEM} {}", if again { L_AGAIN } else { "" }))));
            out.push_str(&format!("<span aria-hidden=\"true\" class=\"{}\"></span>", esc(&format!("{L_THREAD} {}", thread_of(e.status)))));
            if !e.when.is_empty() {
                let class = if again { "sr-only".to_string() } else { format!("{L_WHEN} {}", if e.status == "done" { QUIET } else { "" }) };
                out.push_str(&format!("<p class=\"{}\">{}</p>", esc(&class), esc(&e.when)));
            }
            let inner = match e.status {
                "done" => icon("check", 12),
                "now" => format!("<span class=\"{DOT}\"></span>"),
                _ => String::new(),
            };
            out.push_str(&format!("<span aria-hidden=\"true\" class=\"{}\">{inner}</span>", esc(&format!("{L_MARK} {}", mark_of(e.status)))));
            let card = format!("col-start-2 flex min-w-0 flex-col items-start rounded-(--radius) bg-(--background) p-6 hover:border-[color-mix(in_srgb,var(--foreground)_22%,var(--border))] md:col-start-3 md:row-start-1 min-[61.875rem]:p-8 motion-safe:transition-[translate,border-color] motion-safe:hover:-translate-y-0.5 {LINE}");
            out.push_str(&format!(
                "<div class=\"{}\"><span class=\"mb-3! flex\">{}</span>{}</div></li>",
                esc(&format!("{card} {}", if e.status == "now" { L_CARD_NOW } else { "" })),
                status_html(e.status),
                words(e, L_TITLE, cx)
            ));
        }
    }
    out.push_str("</ol>");
    let note = st(p.get("note"));
    if !note.is_empty() {
        out.push_str(&format!("<p class=\"{}\">{}</p>", esc(T_NOTE), esc(&note)));
    }
    out.push_str("</div>");
}

// ---- Form ----

const INPUT: &str = "h-10 w-full min-w-0 rounded-(--radius) border-(length:--border-width) border-(--input) bg-transparent px-3 text-sm text-(--foreground) placeholder:text-(--muted-foreground)";
const SOFT_FIELDS: &str = "grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-x-4";
const SOFT_GAP: &str = "in-data-form-soft:gap-2!";
const SOFT_WHOLE: &str = "md:in-data-form-soft:col-span-2";
const SOFT_LABEL: &str = "in-data-form-soft:text-[0.8125rem]! in-data-form-soft:text-(--foreground)";
const SOFT_MARK: &str = "in-data-form-soft:text-(--primary)!";
const SOFT_INPUT: &str = "in-data-form-soft:h-auto! in-data-form-soft:min-h-[3.125rem] in-data-form-soft:rounded-(--radius)! in-data-form-soft:border-[length:var(--border-width,0.0625rem)]! in-data-form-soft:border-solid! in-data-form-soft:border-[color-mix(in_srgb,var(--foreground)_12%,transparent)]! in-data-form-soft:bg-[color-mix(in_srgb,var(--background)_45%,var(--muted))]! in-data-form-soft:px-4! in-data-form-soft:py-3! in-data-form-soft:text-base! in-data-form-soft:focus:border-(--primary)!";
const SOFT_BOX: &str = "in-data-form-soft:min-h-[10.625rem]";
const SOFT_SELECT: &str = "in-data-form-soft:appearance-auto!";
const SOFT_BUTTON: &str = "mt-2! max-md:w-full";

fn form(p: &Props, cx: Cx<'_>, out: &mut String) {
    let soft = s(p, "look") == Some("soft");
    out.push_str(&format!(
        // React writes a form's `action` and `method` after its other attributes.
        "<form{}{} class=\"flex w-full flex-col {}\" action=\"/theme-actions/contact\" method=\"post\"",
        attr("data-block-id", s(p, "id")),
        if soft { " data-form-soft=\"\"" } else { "" },
        if soft { "gap-6" } else { "gap-4" }
    ));
    out.push('>');
    out.push_str("<input type=\"hidden\" name=\"form_type\" value=\"contact\"/><div hidden=\"\" aria-hidden=\"true\"><input type=\"text\" tabindex=\"-1\" autoComplete=\"off\" name=\"contact_website\" value=\"\"/></div>");
    if let Some(note) = s(p, "note").filter(|n| !n.is_empty()) {
        out.push_str(&format!("<p class=\"m-0 text-xs text-(--muted-foreground)\">{}</p>", esc(note)));
    }
    slot(p.get("content"), "div", Some(if soft { SOFT_FIELDS } else { "flex flex-col gap-4" }), None, cx, out);
    let class = if soft { format!("{} {} {SOFT_BUTTON} self-start", button::BASE, button::RAISED) } else { format!("{} {} self-start", button::BASE, button::DEFAULT) };
    let label = s(p, "button").filter(|b| !b.is_empty()).unwrap_or(SEND);
    out.push_str(&format!("<button type=\"submit\" class=\"{}\">{}</button></form>", esc(&class), esc(label)));
}

/// `fieldName`.
fn field_name(kind: &str, label: &str) -> String {
    let inner = match kind {
        "name" => "name".to_string(),
        "email" => "email".to_string(),
        "phone" => "phone".to_string(),
        "message" => "body".to_string(),
        _ => {
            let cleaned: String = label.chars().filter(|c| *c != '[' && *c != ']').collect();
            // `.trim().slice(0, 60)`: UTF-16 units.
            let units: Vec<u16> = cleaned.trim().encode_utf16().collect();
            let cut = String::from_utf16_lossy(&units[..units.len().min(60)]);
            if cut.is_empty() {
                "field".to_string()
            } else {
                cut
            }
        }
    };
    format!("contact[{inner}]")
}

fn form_field(p: &Props, _cx: Cx<'_>, out: &mut String) {
    let kind = match s(p, "kind") {
        Some(k @ ("name" | "email" | "phone" | "message")) => k,
        _ => "other",
    };
    let label = s(p, "label").unwrap_or("");
    let saved = s(p, "savedAs").map(str::trim).filter(|v| !v.is_empty());
    let name = field_name(kind, saved.unwrap_or(label));
    let id = s(p, "id");
    let uid = format!("{}-input", id.map(str::to_string).unwrap_or_else(|| name.clone()));
    let shape = match kind {
        "message" => "textarea",
        "other" => s(p, "input").unwrap_or(""),
        _ => "text",
    };
    let help = s(p, "help").filter(|h| !h.is_empty());
    let described = help.map(|_| format!("{uid}-help"));
    let required = super::html::truthy(p, "required");
    let placeholder = s(p, "placeholder").filter(|v| !v.is_empty());
    // An `<input>`'s name comes after its other attributes (React's form handling); a box's and
    // a choice's stays in place.
    let rest = format!("{}{}{}", if required { " required=\"\"" } else { "" }, attr("placeholder", placeholder), attr("aria-describedby", described.as_deref()));
    let common = format!(" id=\"{}\" name=\"{}\"{rest}", esc(&uid), esc(&name));
    let field = join(&[INPUT, bk::FOCUS, SOFT_INPUT]);
    let choices: Vec<&str> = s(p, "options").unwrap_or("").split('\n').map(str::trim).filter(|o| !o.is_empty()).collect();
    if shape == "fixed" {
        out.push_str(&format!(
            "<div{} class=\"hidden\"><input type=\"hidden\" name=\"{}\" value=\"{}\"/></div>",
            attr("data-block-id", id),
            esc(&name),
            esc(choices.first().copied().unwrap_or(""))
        ));
        return;
    }
    let half = p.get("half") == Some(&Json::Bool(true));
    out.push_str(&format!("<div{} class=\"flex flex-col gap-1.5 {SOFT_GAP} {}\">", attr("data-block-id", id), if half { "" } else { SOFT_WHOLE }));
    out.push_str(&format!("<label for=\"{}\" class=\"{}\">{}", esc(&uid), esc(&format!("text-sm {} {SOFT_LABEL}", bk::BODY)), esc(label)));
    if required {
        out.push_str(&format!("<span class=\"{}\"> *</span>", esc(&format!("{} {SOFT_MARK}", bk::MUTED))));
    }
    out.push_str("</label>");
    match shape {
        "textarea" => out.push_str(&format!("<textarea{common} rows=\"4\" class=\"{}\"></textarea>", esc(&join(&[&field, "h-auto py-2", SOFT_BOX])))),
        "select" => {
            let first = p.get("firstChosen") == Some(&Json::Bool(true));
            let chosen = if first { choices.first().copied() } else { Some("") };
            out.push_str(&format!("<select{common} class=\"{}\">", esc(&join(&[&field, SOFT_SELECT]))));
            if !first {
                out.push_str(&format!("<option value=\"\" disabled=\"\"{}>{}</option>", if chosen == Some("") { " selected=\"\"" } else { "" }, esc(placeholder.unwrap_or(label))));
            }
            for c in &choices {
                out.push_str(&format!("<option value=\"{}\"{}>{}</option>", esc(c), if chosen == Some(c) { " selected=\"\"" } else { "" }, esc(c)));
            }
            out.push_str("</select>");
        }
        _ => {
            let (ty, auto) = match kind {
                "email" => ("email", "email"),
                "phone" => ("tel", "tel"),
                "name" => ("text", "name"),
                _ => ("text", "off"),
            };
            out.push_str(&format!("<input id=\"{}\"{rest} type=\"{ty}\" autoComplete=\"{auto}\" class=\"{}\" name=\"{}\"/>", esc(&uid), esc(&field), esc(&name)));
        }
    }
    if let (Some(h), Some(d)) = (help, &described) {
        out.push_str(&format!("<p id=\"{}\" class=\"m-0 text-xs {}\">{}</p>", esc(d), bk::MUTED, esc(h)));
    }
    out.push_str("</div>");
}

// ---- Collection card ----

/// `BlocksCollectionCard` (`sections/blocks-theme-commerce.tsx` over `blocks-collection-card.tsx`):
/// its collection (`resolved`, loaded with the page's blocks in `home_data.rs`), the chosen one or
/// the store's Nth; none found draws nothing on the shop.
fn collection_card(p: &Props, cx: Cx<'_>, out: &mut String) {
    let handle = s(p, "collectionHandle").map(str::trim).unwrap_or("");
    let nth = p.get("fallback").and_then(Json::as_f64).map(|f| (f + 0.5).floor()).unwrap_or(0.0);
    let Some(resolved) = p.get("resolved") else {
        if !handle.is_empty() || nth > 0.0 {
            cx.skip("BlocksCollectionCard:collection");
        }
        return;
    };
    let Some(c) = resolved.as_object() else { return };
    const MEDIA: &str = "relative w-full overflow-hidden rounded-(--radius) bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover [&_img]:transition-transform [&_img]:duration-500 group-hover/card:[&_img]:scale-[1.03]";
    const TITLE: &str = "text-base font-medium group-hover/card:underline underline-offset-4";
    const COUNT: &str = "text-xs opacity-75";
    let ratio = match s(p, "ratio") {
        Some("square") => "aspect-square",
        Some("landscape") => "aspect-[4/3]",
        Some("tall") => "aspect-[2/3]",
        _ => "aspect-[4/5]",
    };
    let title = c.get("title").and_then(Json::as_str).unwrap_or("");
    let count = (p.get("showCount") != Some(&Json::Bool(false))).then(|| {
        let n = c.get("productCount").and_then(Json::as_f64).unwrap_or(0.0);
        format!("{} {}", super::html::num(n), if n == 1.0 { "product" } else { "products" })
    });
    let picture = match c.get("imageUrl").and_then(Json::as_str).filter(|u| !u.is_empty()) {
        Some(url) => {
            let img = super::home::Pic { url, variants: c.get("imageVariants").and_then(Json::as_object), thumbhash: None, width: None };
            let o = super::home::PicOpts { alt: "", fill: true, sizes: Some("(min-width: 48rem) 50vw, 100vw"), ..Default::default() };
            super::home::picture(&img, &o).unwrap_or_default()
        }
        None => format!("<div class=\"{}\">{}</div>", esc("absolute inset-0 flex items-center justify-center text-(--muted-foreground) [&_svg]:size-12"), super::card::IMAGE_PLACEHOLDER),
    };
    let href = format!("/collections/{}", c.get("handle").and_then(Json::as_str).unwrap_or(""));
    out.push_str("<div class=\"w-full\">");
    if s(p, "textPosition") == Some("overlay") {
        out.push_str(&format!(
            "<a href=\"{}\" data-slot=\"collection-card\" class=\"{}\"><div class=\"{}\">{picture}</div><span class=\"{}\"></span><span class=\"{}\"><span class=\"{}\">{}</span>",
            esc(&href),
            esc(&format!("group/card relative block min-w-0 overflow-hidden rounded-(--radius) no-underline {ratio}")),
            esc(&format!("{MEDIA} h-full")),
            esc("pointer-events-none absolute inset-0 bg-linear-to-t from-black/60 via-black/10 to-transparent"),
            esc("absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-4 text-white"),
            esc(TITLE),
            esc(title)
        ));
        if let Some(n) = &count {
            out.push_str(&format!("<span class=\"{COUNT}\">{}</span>", esc(n)));
        }
        out.push_str("</span></a></div>");
        return;
    }
    out.push_str(&format!(
        "<a href=\"{}\" data-slot=\"collection-card\" class=\"group/card flex min-w-0 flex-col gap-3 text-(--foreground) no-underline\"><div class=\"{}\">{picture}</div><span class=\"flex min-w-0 flex-col gap-1\"><span class=\"{}\">{}</span>",
        esc(&href),
        esc(&format!("{MEDIA} {ratio}")),
        esc(TITLE),
        esc(title)
    ));
    if let Some(n) = &count {
        out.push_str(&format!("<span class=\"{}\">{}</span>", esc(&format!("{COUNT} text-(--muted-foreground)")), esc(n)));
    }
    out.push_str("</span></a></div>");
}

// ---- Stat ----

fn stat(p: &Props, out: &mut String) {
    let value = s(p, "value").unwrap_or("");
    let label = s(p, "label").unwrap_or("");
    let size = s(p, "size").unwrap_or("");
    let size_class = match size {
        "large" => "text-5xl md:text-6xl",
        "figure" => "text-[clamp(2rem,1.3rem+2.6vw,4rem)] font-bold tracking-[-0.04em]",
        _ => "text-3xl md:text-4xl",
    };
    const SIDE: &str = "text-[0.45em] leading-none font-semibold tracking-[0.02em] text-(--muted-foreground)";
    let counts = size == "figure" && is_plain_number(value);
    let after = s(p, "after").unwrap_or("");
    let apart = if after.trim().encode_utf16().count() > 2 { " ms-[0.3em]!" } else { "" };
    out.push_str(&format!(
        "<div{} class=\"{}\"><p class=\"{}\">",
        attr("data-block-id", s(p, "id")),
        esc(&join(&["flex flex-col gap-1", if s(p, "alignment") == Some("center") { "items-center text-center" } else { "" }])),
        esc(&join(&["font-(family-name:--font-heading) text-(--foreground) leading-none", size_class]))
    ));
    let before = s(p, "before").unwrap_or("");
    if !before.is_empty() {
        out.push_str(&format!("<span class=\"{SIDE}\">{}</span>", esc(before)));
    }
    if counts {
        out.push_str(&format!("<span class=\"\">{}</span>", esc(value)));
    } else {
        out.push_str(&esc(value));
    }
    if !after.is_empty() {
        out.push_str(&format!("<span class=\"{SIDE}{apart}\">{}</span>", esc(after)));
    }
    out.push_str("</p>");
    if !label.is_empty() {
        out.push_str(&format!("<p class=\"{} {}\">{}</p>", if size == "figure" { "text-[0.8125rem]" } else { "text-sm" }, bk::MUTED, esc(label)));
    }
    out.push_str("</div>");
}

/// `/^\d+(\.\d+)?$/`.
fn is_plain_number(v: &str) -> bool {
    let mut parts = v.splitn(2, '.');
    let whole = parts.next().unwrap_or("");
    let ok = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    ok(whole) && parts.next().is_none_or(ok)
}

/// What the client parts do in the browser, for the blocks in `trees`: a single-open accordion's
/// rows share one name, a kit form shows its thanks or error line after the post, and a
/// "figure" stat counts up the first time it is seen.
pub fn script_body(trees: &[&[Json]]) -> String {
    #[derive(Default)]
    struct Found {
        forms: serde_json::Map<String, Json>,
        single: Vec<String>,
        counts: Vec<String>,
    }
    fn walk(items: &[Json], f: &mut Found) {
        for item in items {
            if super::hidden(item) {
                continue;
            }
            let props = item.get("props").and_then(Json::as_object);
            let get = |k: &str| props.and_then(|p| p.get(k));
            let id = get("id").and_then(Json::as_str).unwrap_or("").to_string();
            match item.get("type").and_then(Json::as_str) {
                Some("KitAccordion") if get("multiOpen") == Some(&Json::Bool(false)) && !id.is_empty() => f.single.push(id),
                Some("KitStat") if get("size").and_then(Json::as_str) == Some("figure") && !id.is_empty() => f.counts.push(id),
                Some("KitForm") if !id.is_empty() => {
                    let text = |k: &str, d: &str| get(k).and_then(Json::as_str).map(str::to_string).unwrap_or_else(|| d.into());
                    f.forms.insert(id, json!([text("thanks", "Thanks, we got your message and will reply soon."), text("error", "That did not send. Check the email or phone and try again.")]));
                }
                _ => {}
            }
            if let Some(p) = props {
                for v in p.values() {
                    if let Some(a) = v.as_array() {
                        if a.iter().any(|c| c.get("type").is_some() && c.get("props").is_some()) {
                            walk(a, f);
                        }
                    }
                }
            }
        }
    }
    let mut f = Found::default();
    for t in trees {
        walk(t, &mut f);
    }
    let ids = |v: &[String]| Json::from(v.to_vec()).to_string().replace('<', "\\u003c");
    let mut js = String::new();
    if !f.single.is_empty() {
        js.push_str(&format!(
            r#"{{const D=document;for(const id of {}){{const r=D.querySelector('[data-kit-accordion][data-block-id="'+CSS.escape(id)+'"]');if(!r)continue;const n='accordion-'+Math.random().toString(36).slice(2);for(const d of r.querySelectorAll('details'))if(d.parentElement?.closest('[data-kit-accordion]')===r)d.name=n}}}}"#,
            ids(&f.single)
        ));
    }
    if !f.forms.is_empty() {
        let cfg = Json::Object(f.forms).to_string().replace('<', "\\u003c");
        js.push_str(&format!(
            r#"{{const F={cfg},s=new URLSearchParams(location.search).get('form_posted');if(s==='contact'||s==='contact_error')for(const f of document.querySelectorAll('form[action="/theme-actions/contact"][data-block-id]')){{const w=F[f.dataset.blockId];if(!w)continue;const p=document.createElement('p');p.setAttribute('role','status');p.className='m-0 text-sm text-(--muted-foreground) in-data-form-soft:rounded-(--radius) in-data-form-soft:border-[length:var(--border-width,0.0625rem)] in-data-form-soft:border-solid in-data-form-soft:border-(--border) in-data-form-soft:px-4 in-data-form-soft:py-3 in-data-form-soft:text-base in-data-form-soft:text-(--foreground)';p.textContent=s==='contact'?w[0]:w[1];f.querySelector(':scope>button[type=submit]')?.before(p)}}}}"#
        ));
    }
    if !f.counts.is_empty() {
        js.push_str(&format!(
            r#"if(!matchMedia('(prefers-reduced-motion: reduce)').matches)for(const id of {}){{const el=document.querySelector('[data-block-id="'+CSS.escape(id)+'"]>p>span:not([class*="0.45em"])');if(!el)continue;const v=el.textContent,t=Number(v),d=(v.split('.')[1]||'').length;const w=new IntersectionObserver(([e])=>{{if(!e?.isIntersecting)return;w.disconnect();const s=performance.now(),st=n=>{{const k=Math.min(1,(n-s)/1400);el.textContent=k<1?(t*(1-(1-k)**4)).toFixed(d):v;if(k<1)requestAnimationFrame(st)}};requestAnimationFrame(st)}},{{threshold:0.6}});w.observe(el)}}"#,
            ids(&f.counts)
        ));
    }
    if js.is_empty() {
        js
    } else {
        format!("(()=>{{{js}}})()")
    }
}

#[cfg(test)]
#[path = "content_kit_tests.rs"]
mod tests;

//! `BlocksMenu` in every look (blocks-menu.tsx: a footer column, a column that folds on a phone
//! (blocks-menu-fold.tsx), a row, a policies row with dots, and the header bar whose sub-menus
//! open in panels with a product preview: blocks-menu-bar.tsx, blocks-menu-panel.tsx,
//! blocks-menu-preview.tsx) and `BlocksMobileMenu` (blocks-mobile-menu.tsx, and with `rows` the
//! drawer of blocks-menu-drawer.tsx with its head and foot slots). Server markup only: what opens
//! and closes is the page script's (header.rs `script`).
use super::header::{float, header_button, icon, menu_of, Link, COOKIE_SETTINGS};
use super::html::{attr, bk, esc, s, safe_href, yes, WIDE_INNER};
use super::{slot, Cx, Props};
use serde_json::Value as Json;

mod menu_cls {
    pub const HEADING: &str = "text-sm font-medium";
    pub const CAPS: &str = "text-sm! leading-normal! font-medium! tracking-[0.08em]! uppercase!";
    pub const SMALL: &str = "text-[0.8125rem] hover:underline";
    pub const LINK: &str = "text-(--muted-foreground)! no-underline transition-colors hover:text-(--foreground)!";
    pub const DOTS: &str = "gap-y-2 [&>li+li]:before:mx-3 [&>li+li]:before:text-(--muted-foreground) [&>li+li]:before:content-['·'/'']";
    pub const BRIGHT_HEADING: &str = "text-xs! leading-normal! font-semibold! tracking-[0.08em]! text-[color-mix(in_srgb,var(--muted-foreground)_75%,var(--background))]!";
    pub const BRIGHT_TITLE: &str = "flex min-h-11 items-center";
    pub const BRIGHT: &str = "inline-block text-[0.9375rem] text-(--foreground)! no-underline opacity-[0.86] transition-[color,opacity,translate] hover:text-(--primary)! hover:opacity-100 motion-safe:hover:translate-x-[0.1875rem]";
    pub const TALL: &str = "max-md:inline-flex max-md:min-h-11 max-md:items-center";
    pub const FOLDED_LINK: &str = "max-md:inline-block max-md:py-1.5 max-md:leading-normal";
    pub const FOLD_BUTTON: &str = "flex w-full cursor-pointer items-center justify-between gap-2 border-0! border-t! border-solid! border-(--border)! bg-transparent! px-0! py-2! text-start font-(family-name:--font-heading)! md:hidden";
    pub const FOLD_CHEVRON: &str = "shrink-0 motion-safe:transition-transform";
}

/// `safeHref(href) ?? '#'`.
fn href_or_hash(h: &str) -> String {
    safe_href(h).unwrap_or_else(|| "#".into())
}

/// The id React's `useId` gives the folding column's list. React numbers it by the block's place
/// in the whole page tree, which this port does not track: the same id is used on both ends
/// (button and list), so it works, but its text differs from Next's `_R_…_`.
fn fold_id(block_id: Option<&str>) -> String {
    let tail: String = block_id.unwrap_or("menu").chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_lowercase()).collect();
    format!("_R_{tail}_")
}

pub(super) fn menu(p: &Props, cx: Cx<'_>, out: &mut String) {
    let row = s(p, "layout") == Some("row");
    let panels = yes(p, "panels");
    let heading = match p.get("heading") {
        None | Some(Json::Null) => "",
        Some(Json::String(t)) => t.as_str(),
        Some(_) => {
            cx.skip("BlocksMenu:heading");
            return;
        }
    };
    let resolved = menu_of(p, cx, true, row && panels);
    let no_cookie = yes(p, "noCookieLink");
    let links: Vec<&Link> = resolved.as_ref().map(|m| m.links.iter().filter(|l| !no_cookie || l.href != COOKIE_SETTINGS).collect()).unwrap_or_default();
    // `menuView`: no links (and not in the editor) draws nothing.
    if links.is_empty() {
        return;
    }
    let resolved = resolved.as_ref().unwrap();
    let id = s(p, "id");
    let hide = yes(p, "hideOnPhone");
    if row && panels {
        let preview = super::header::js_string(p.get("preview"));
        bar(id, &resolved.title, &links, preview.as_deref().filter(|c| !c.is_empty()), hide, out);
        return;
    }
    let title = if !heading.is_empty() {
        heading
    } else if row {
        ""
    } else {
        resolved.title.as_str()
    };
    let (caps, fold, small, dots, bright, tall) = (yes(p, "capsHeading"), yes(p, "foldOnPhone"), yes(p, "smallLinks"), yes(p, "dots"), yes(p, "bright"), yes(p, "tallLinks"));
    let look = if bright { menu_cls::BRIGHT.to_string() } else { format!("{} {}", if small { menu_cls::SMALL } else { "text-sm" }, menu_cls::LINK) };
    let tap = if tall {
        format!(" {}", menu_cls::TALL)
    } else if fold {
        format!(" {}", menu_cls::FOLDED_LINK)
    } else {
        String::new()
    };
    let heading_look = if bright {
        menu_cls::BRIGHT_HEADING
    } else if caps {
        menu_cls::CAPS
    } else {
        ""
    };
    let mut list = format!(
        "<ul class=\"{}\">",
        esc(&format!("m-0 flex list-none p-0 {}", if row { format!("flex-row flex-wrap {}", if dots { menu_cls::DOTS } else { "gap-6" }) } else { "flex-col gap-3".to_string() }))
    );
    for l in &links {
        list.push_str(&format!("<li><a href=\"{}\" class=\"{}\">{}</a></li>", esc(&href_or_hash(&l.href)), esc(&format!("{look} {}{tap}", bk::FOCUS)), esc(&l.label)));
    }
    list.push_str("</ul>");
    let nav_class = format!(
        "{} {}",
        if row {
            "flex flex-row flex-wrap items-center gap-6".to_string()
        } else {
            format!(
                "flex min-w-[8rem] flex-col {}{}",
                if bright {
                    ""
                } else if caps {
                    "gap-3"
                } else {
                    "gap-4"
                },
                if fold && !bright { " max-md:pb-3" } else { "" }
            )
        },
        if hide { "max-md:hidden" } else { "" }
    );
    let nav_class = nav_class.trim();
    out.push_str(&format!("<nav{} class=\"{}\" aria-label=\"{}\">", attr("data-block-id", id), esc(nav_class), esc(title)));
    if !title.is_empty() && fold && !row {
        let class = if heading_look.is_empty() { menu_cls::HEADING } else { heading_look };
        let list_id = fold_id(id);
        out.push_str(&format!(
            "<button type=\"button\" aria-expanded=\"false\" aria-controls=\"{}\" class=\"{}\">{}<span class=\"{} \">{}</span></button>",
            esc(&list_id),
            esc(&format!("{} {} {class} {}{}", menu_cls::FOLD_BUTTON, bk::HEADING, bk::FOCUS, if bright { " min-h-11" } else { "" })),
            esc(title),
            menu_cls::FOLD_CHEVRON,
            icon("chevron-down", 16)
        ));
        out.push_str(&format!(
            "<p class=\"{}\">{}</p>",
            esc(&format!("{} {class}{} max-md:hidden", bk::HEADING, if bright { format!(" {}", menu_cls::BRIGHT_TITLE) } else { String::new() })),
            esc(title)
        ));
        out.push_str(&format!("<div id=\"{}\" class=\"max-md:hidden\">{list}</div>", esc(&list_id)));
    } else {
        if !title.is_empty() {
            out.push_str(&format!(
                "<p class=\"{}\">{}</p>",
                esc(&format!(
                    "{} {}{}",
                    bk::HEADING,
                    if heading_look.is_empty() { "text-sm font-medium" } else { heading_look },
                    if bright { format!(" {}", menu_cls::BRIGHT_TITLE) } else { String::new() }
                )),
                esc(title)
            ));
        }
        out.push_str(&list);
    }
    out.push_str("</nav>");
}

// ---- the header bar (BlocksMenuBar, BlocksMenuPanel, BlocksMenuPreview) ----

mod bar_cls {
    pub const LIST: &str = "m-0 flex list-none items-center gap-10 p-0";
    pub const START: &str = "relative -mr-10! w-0 self-stretch";
    pub const CHEVRON: &str = "motion-safe:transition-transform motion-safe:duration-300";
    pub const INDICATOR: &str = "pointer-events-none absolute bottom-[-0.125rem] left-0 h-0.5 w-0 rounded-full bg-(--primary) opacity-0 shadow-[0_0_0.5rem_color-mix(in_srgb,var(--primary)_70%,transparent)] [&.is-on]:opacity-100 motion-safe:transition-[transform,width,opacity] motion-safe:duration-[450ms] motion-safe:ease-[cubic-bezier(0.34,1.3,0.64,1)] [&.is-snap]:transition-none";
    pub const LINKS: &str = "flex min-w-0 flex-1 flex-col";
    pub const LINKS_BESIDE: &str = "flex min-w-0 shrink basis-2/5 flex-col";
    pub const ROWS: &str = "m-0 flex list-none flex-col p-0 [&>li+li]:border-t [&>li+li]:border-solid [&>li+li]:border-(--border)";
    pub const ROWS_WIDE: &str = "m-0 grid list-none grid-cols-3 gap-x-6 p-0 [&>li]:border-b [&>li]:border-solid [&>li]:border-(--border)";
    pub const ROW_QUIET: &str = "text-(--muted-foreground)!";
    pub const GROUPS: &str = "m-0 grid list-none grid-cols-3 gap-x-12 gap-y-8 p-0";
    pub const GROUP_HEAD: &str = "text-(--foreground)! font-semibold";
    pub const SUBS: &str = "m-0 flex list-none flex-col gap-3 pt-0 pr-0 pb-3! pl-3!";
    pub const SUB: &str = "text-[0.9375rem] leading-6 text-(--muted-foreground)! no-underline hover:text-(--foreground)! hover:underline";
    pub const DRAWN: &str = "relative after:absolute after:inset-x-0 after:-bottom-0.5 after:h-px after:origin-left after:scale-x-0 after:bg-current motion-safe:after:transition-transform motion-safe:after:duration-[400ms] group-hover/link:after:scale-x-100 group-focus-visible/link:after:scale-x-100";
    pub const PREVIEW_ZONE: &str = "flex min-w-0 shrink basis-3/5 flex-col gap-4";
}

fn bar_link() -> String {
    format!("m-0 inline-flex min-h-10 cursor-pointer items-center gap-1 border-0! bg-transparent! px-0! py-2! text-[0.9375rem]! leading-normal font-bold! tracking-[0.05em]! whitespace-nowrap text-(--foreground)! uppercase! no-underline opacity-65 transition-opacity hover:opacity-100 aria-expanded:opacity-100 {}", float::LINK)
}

fn bar_panel() -> String {
    format!("absolute inset-x-0 top-full z-20 grid grid-rows-[0fr] border-0 border-b border-solid border-(--border) bg-(--background) opacity-0 shadow-[0_0.75rem_1.5rem_rgb(0_0_0/8%)] invisible before:absolute before:inset-x-0 before:bottom-full before:hidden before:h-6 before:content-[''] motion-safe:transition-[grid-template-rows,opacity,visibility] motion-safe:duration-[460ms] data-open:visible motion-safe:data-open:transition-[grid-template-rows,opacity] data-open:grid-rows-[1fr] data-open:opacity-100 data-open:before:block {}", float::panel())
}

fn bar_row() -> String {
    format!("group/link flex min-h-11 items-center justify-between gap-3 border-l-2 border-solid border-transparent pl-3 text-base font-medium no-underline transition-colors hover:border-(--primary) hover:text-(--foreground)! [&>svg]:shrink-0 [&>svg]:-rotate-90 motion-safe:[&>svg]:transition-transform motion-safe:[&>svg]:duration-[400ms] motion-safe:hover:[&>svg]:rotate-0 {}", float::ROW)
}

fn bar_all() -> String {
    format!("group/link mt-auto! flex items-center justify-between gap-4 border-0 border-t border-solid border-(--border) pt-6 font-(family-name:--font-heading) text-xl font-medium text-(--foreground)! no-underline motion-safe:[&>svg]:transition-transform motion-safe:[&>svg]:duration-[400ms] motion-safe:hover:[&>svg]:rotate-90 {}", float::ALL)
}

fn bar(id: Option<&str>, label: &str, links: &[&Link], preview: Option<&str>, hide: bool, out: &mut String) {
    out.push_str(&format!(
        "<nav{} aria-label=\"{}\"{}><ul class=\"{}\"><li aria-hidden=\"true\" class=\"{}\"><span class=\"{}\"></span></li>",
        attr("data-block-id", id),
        esc(if label.is_empty() { "Primary" } else { label }),
        if hide { " class=\"max-md:hidden\"" } else { "" },
        esc(bar_cls::LIST),
        esc(bar_cls::START),
        esc(bar_cls::INDICATOR)
    ));
    let link_class = esc(&bar_link());
    for (index, link) in links.iter().enumerate() {
        let href = href_or_hash(&link.href);
        if link.links.is_empty() {
            out.push_str(&format!("<li data-item=\"{index}\"><a data-menu-link=\"\" href=\"{}\" class=\"{link_class}\">{}</a></li>", esc(&href), esc(&link.label)));
            continue;
        }
        let panel_id = format!("{}-panel-{index}", id.unwrap_or("menu"));
        out.push_str(&format!(
            "<li data-item=\"{index}\"><button type=\"button\" data-menu-link=\"\" data-trigger=\"{index}\" aria-expanded=\"false\" aria-controls=\"{}\" class=\"{link_class}\">{}<span class=\"{}\">{}</span></button>",
            esc(&panel_id),
            esc(&link.label),
            bar_cls::CHEVRON,
            icon("chevron-down", 16)
        ));
        out.push_str(&format!(
            "<div id=\"{}\" data-panel=\"{index}\" class=\"{}\"><div class=\"{}\"><div class=\"{}\" style=\"margin-inline:auto\">",
            esc(&panel_id),
            esc(&bar_panel()),
            esc(&format!("min-h-0 overflow-hidden {}", float::PANEL_CLIP)),
            esc(&format!("{WIDE_INNER} {}", float::PANEL_BOX))
        ));
        panel(link, preview, out);
        out.push_str("</div></div></div></li>");
    }
    out.push_str("</ul></nav>");
}

fn panel(link: &Link, preview: Option<&str>, out: &mut String) {
    let inner = esc(&format!("flex gap-12 py-12 {}", float::PANEL_INNER));
    let row = bar_row();
    out.push_str(&format!("<div class=\"{inner}\">"));
    if link.links.iter().any(|c| !c.links.is_empty()) {
        out.push_str(&format!("<ul class=\"{}\">", esc(&format!("{} flex-1", bar_cls::GROUPS))));
        for child in &link.links {
            out.push_str(&format!(
                "<li><a href=\"{}\" class=\"{}\"><span class=\"{}\">{}</span>{}</a><ul class=\"{}\">",
                esc(&href_or_hash(&child.href)),
                esc(&format!("{row} {}", bar_cls::GROUP_HEAD)),
                esc(bar_cls::DRAWN),
                esc(&child.label),
                icon("chevron-down", 14),
                esc(bar_cls::SUBS)
            ));
            for leaf in &child.links {
                out.push_str(&format!("<li><a href=\"{}\" class=\"{}\">{}</a></li>", esc(&href_or_hash(&leaf.href)), esc(bar_cls::SUB), esc(&leaf.label)));
            }
            out.push_str("</ul></li>");
        }
        out.push_str("</ul></div>");
        return;
    }
    out.push_str(&format!(
        "<div class=\"{}\"><ul class=\"{}\">",
        esc(if preview.is_some() { bar_cls::LINKS_BESIDE } else { bar_cls::LINKS }),
        esc(if link.links.len() > 10 { bar_cls::ROWS_WIDE } else { bar_cls::ROWS })
    ));
    for child in &link.links {
        out.push_str(&format!(
            "<li><a href=\"{}\" class=\"{}\"><span class=\"{}\">{}</span>{}</a></li>",
            esc(&href_or_hash(&child.href)),
            esc(&format!("{row} {}", bar_cls::ROW_QUIET)),
            esc(bar_cls::DRAWN),
            esc(&child.label),
            icon("chevron-down", 14)
        ));
    }
    out.push_str("</ul>");
    if let Some(href) = safe_href(&link.href).filter(|h| h != "#") {
        out.push_str(&format!(
            "<a href=\"{}\" class=\"{}\"><span class=\"{}\">All {}</span>{}</a>",
            esc(&href),
            esc(&bar_all()),
            esc(bar_cls::DRAWN),
            esc(&link.label),
            icon("arrow", 20)
        ));
    }
    out.push_str("</div>");
    if preview.is_some() {
        // `BlocksMenuPreview` before its products load: three empty tiles.
        let media = esc(&preview_media());
        out.push_str(&format!(
            "<div class=\"{}\" aria-hidden=\"true\"><div class=\"{}\"><span class=\"{media}\"></span><span class=\"{media}\"></span><span class=\"{media}\"></span></div></div>",
            esc(bar_cls::PREVIEW_ZONE),
            esc(&format!("{} motion-safe:animate-pulse mt-9!", preview_grid()))
        ));
    }
    out.push_str("</div>");
}

pub(super) fn preview_grid() -> String {
    format!("m-0 grid list-none grid-cols-3 gap-6 p-0 {}", float::PREVIEW_GRID)
}

pub(super) fn preview_media() -> String {
    format!("grid aspect-square place-items-center overflow-hidden rounded-(--radius) bg-(--color-card-media,var(--muted)) p-[8%] [&>img]:size-full [&>img]:object-contain [&>img]:mix-blend-multiply motion-safe:[&>img]:transition-transform motion-safe:[&>img]:duration-500 group-hover/tile:[&>img]:scale-[1.04] {}", float::PREVIEW_MEDIA)
}

// ---- BlocksMobileMenu ----

mod drawer_cls {
    pub const FOOT: &str = "mt-auto! flex flex-col gap-4 border-0 border-t border-solid border-(--border) pt-4";
    pub const ROW: &str = "m-0 flex w-full cursor-pointer list-none items-center justify-between border-0 bg-transparent py-4 text-base font-medium text-(--foreground)! no-underline [&::-webkit-details-marker]:hidden [&>svg]:shrink-0 motion-safe:[&>svg]:transition-transform";
    pub const LIST: &str = "m-0 flex list-none flex-col p-0 [&>li]:border-0 [&>li]:border-b [&>li]:border-solid [&>li]:border-(--border)";
    pub const SUBS: &str = "m-0 flex list-none flex-col gap-3 pt-0 pr-0 pb-4! pl-3!";
}

fn drawer_dialog() -> String {
    format!("fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(22.5rem,88vw)] max-w-none flex-col overflow-y-auto border-0 bg-(--background) p-4 text-(--foreground) backdrop:bg-black/40 open:flex motion-safe:transition-[translate] motion-safe:duration-300 starting:-translate-x-full {}", float::drawer())
}

fn drawer_sub() -> String {
    format!("text-sm leading-6 text-(--muted-foreground)! no-underline hover:text-(--foreground)! {}", float::DRAWER_SUB)
}

/// The phone menu button's classes (`ICON_BUTTON` in blocks-mobile-menu.tsx).
pub(super) fn icon_button() -> String {
    format!("inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0! bg-transparent! text-(--foreground)! hover:bg-(--muted)! {}", bk::FOCUS)
}

pub(super) fn mobile_menu(p: &Props, cx: Cx<'_>, out: &mut String) {
    let rows = yes(p, "rows");
    let menu = menu_of(p, cx, false, rows);
    let links = menu.as_ref().map(|m| m.links.as_slice()).unwrap_or(&[]);
    if links.is_empty() {
        return;
    }
    let menu = menu.as_ref().unwrap();
    let id = s(p, "id");
    if !rows {
        out.push_str(&format!(
            "<div{} class=\"md:hidden\"><button type=\"button\" aria-label=\"Open menu\" aria-expanded=\"false\" class=\"{}\">{}</button></div>",
            attr("data-block-id", id),
            esc(&icon_button()),
            icon("menu", 20)
        ));
        return;
    }
    let button = header_button();
    out.push_str(&format!(
        "<div{} class=\"{}\"><button type=\"button\" aria-label=\"Open menu\" aria-expanded=\"false\" class=\"{}\">{}</button>",
        attr("data-block-id", id),
        if yes(p, "upToTablet") { "lg:hidden" } else { "md:hidden" },
        esc(&format!("{button} size-10!")),
        icon("menu", 21)
    ));
    out.push_str(&format!(
        "<dialog data-bk-drawer=\"\" aria-label=\"{}\" class=\"{}\"><div class=\"{}\"><div>",
        esc(if menu.title.is_empty() { "Menu" } else { &menu.title }),
        esc(&drawer_dialog()),
        esc(&format!("mb-1! flex items-center justify-between gap-3 border-0 border-b border-solid border-(--border) pb-4 {}", float::DRAWER_HEAD))
    ));
    slot(p.get("head"), "div", None, None, cx, out);
    out.push_str(&format!(
        "</div><button type=\"button\" aria-label=\"Close menu\" class=\"{}\">{}</button></div><ul class=\"{}\">",
        esc(&format!("{button} {}", float::CLOSE)),
        icon("close", 18),
        esc(drawer_cls::LIST)
    ));
    let row = esc(drawer_cls::ROW);
    let sub = esc(&drawer_sub());
    if yes(p, "account") {
        out.push_str(&format!("<li><a href=\"/account\" class=\"{row}\">Account</a></li>"));
    }
    for link in links {
        if link.links.is_empty() {
            out.push_str(&format!("<li><a href=\"{}\" class=\"{row}\">{}</a></li>", esc(&href_or_hash(&link.href)), esc(&link.label)));
            continue;
        }
        out.push_str(&format!(
            "<li><details class=\"group/row\"><summary class=\"{}\">{}{}</summary><ul class=\"{}\">",
            esc(&format!("{} group-open/row:[&>svg]:rotate-180", drawer_cls::ROW)),
            esc(&link.label),
            icon("chevron-down", 16),
            esc(drawer_cls::SUBS)
        ));
        for child in &link.links {
            out.push_str(&format!("<li><a href=\"{}\" class=\"{sub}\">{}</a>", esc(&href_or_hash(&child.href)), esc(&child.label)));
            if !child.links.is_empty() {
                out.push_str(&format!("<ul class=\"{}\">", esc(&format!("{} pt-3!", drawer_cls::SUBS))));
                for leaf in &child.links {
                    out.push_str(&format!("<li><a href=\"{}\" class=\"{sub}\">{}</a></li>", esc(&href_or_hash(&leaf.href)), esc(&leaf.label)));
                }
                out.push_str("</ul>");
            }
            out.push_str("</li>");
        }
        out.push_str("</ul></details></li>");
    }
    out.push_str("</ul>");
    // `foot` is always a slot render (the field is a slot), so its box is always drawn.
    out.push_str(&format!("<div class=\"{}\">", esc(drawer_cls::FOOT)));
    slot(p.get("foot"), "div", None, None, cx, out);
    out.push_str("</div></dialog></div>");
}

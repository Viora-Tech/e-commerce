//! The email look (packages/notifications/src/emails): theme, the card shell (header, help box,
//! footer), the shared parts (`components.tsx`, `items-panel.tsx`) and every block
//! (`emails/blocks`), drawn from block JSON the composers build.
use super::html::{button as rbutton, column, container, document, el, frag, img, link, preview, row, section, st, t, text, when, Node, OMap, Style, SV};
use super::js::{j, num, ulen, J};
use serde_json::Value;

pub mod theme {
    pub const PAGE: &str = "#ffffff";
    pub const PANEL: &str = "#f4f3ef";
    pub const SOFT: &str = "#f8f7f4";
    pub const INK: &str = "#161615";
    pub const BODY: &str = "#55534d";
    pub const MUTED: &str = "#8a8882";
    pub const FAINT: &str = "#a3a19a";
    pub const BORDER: &str = "#e4e2dd";
    pub const HAIRLINE: &str = "#eeede9";
    pub const ACCENT: &str = "#6d28d9";
    pub const GOOD: &str = "#15803d";
    pub const GOOD_BG: &str = "#ecf7ef";
    pub const BAD: &str = "#b42318";
    pub const BAD_BG: &str = "#fdf0ee";
    pub const BUTTON: &str = "#161615";
    pub const ON_BUTTON: &str = "#ffffff";
    pub const FONT: &str = "'Times New Roman', Times, Tinos, Georgia, serif";
}

fn is_hex(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn luminance(hex: &str) -> f64 {
    let n = i64::from_str_radix(&hex[1..], 16).unwrap_or(0);
    let ch = |v: i64| {
        let c = v as f64 / 255.0;
        if c <= 0.03928 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255)
}

/// `accentColour(brand)`.
pub fn accent_colour(brand: J) -> String {
    let c = brand.k("colour").st().filter(|c| is_hex(c)).unwrap_or(theme::ACCENT);
    if luminance(c) > 0.6 {
        theme::ACCENT.into()
    } else {
        c.into()
    }
}

/// `brandColours(brand)`.
pub fn brand_colours(brand: J) -> (String, String) {
    let bg = brand.k("colour").st().filter(|c| is_hex(c)).unwrap_or(theme::BUTTON);
    let fg = brand.k("onColour").st().filter(|c| is_hex(c)).unwrap_or(theme::ON_BUTTON);
    if luminance(bg) > 0.85 {
        (theme::BUTTON.into(), theme::ON_BUTTON.into())
    } else {
        (bg.into(), fg.into())
    }
}

/// `whatsappLink(phone)`.
pub fn whatsapp_link(phone: Option<&str>) -> Option<String> {
    let digits: String = phone.unwrap_or("").chars().filter(char::is_ascii_digit).collect();
    (digits.len() >= 8).then(|| format!("https://wa.me/{digits}"))
}

/// `emailAsset(shopUrl, name)`.
pub fn email_asset(shop: Option<&str>, name: &str) -> Option<String> {
    let shop = shop.filter(|s| !s.is_empty())?;
    Some(format!("{}/email/{name}.png", shop.strip_suffix('/').unwrap_or(shop)))
}

pub struct Labels;
impl Labels {
    pub const SHOP: &'static str = "Shop";
    pub const TRACK: &'static str = "Track order";
    pub const CONTACT: &'static str = "Contact";
    pub const HELP_TITLE: &'static str = "Questions about your order?";
    pub const HELP_BODY: &'static str = "Reply to this email";
    pub const WHATSAPP_US: &'static str = "WhatsApp us";
    pub const UNSUBSCRIBE: &'static str = "Unsubscribe";
}

fn p(k: &str, v: impl Into<SV>) -> OMap {
    OMap::new().set(k, v)
}

fn cls(c: &str) -> OMap {
    p("className", c)
}

fn href(u: &str) -> OMap {
    p("href", u)
}

// ---- shell ----

const RESPONSIVE: &str = "\n@media only screen and (max-width: 560px) {\n  .k-pad { padding-left: 22px !important; padding-right: 22px !important; }\n  .k-title { font-size: 31px !important; line-height: 36px !important; }\n  .k-stack { display: block !important; width: 100% !important; }\n  .k-gap { display: block !important; width: 100% !important; height: 12px !important; }\n}";

pub struct Shell<'a> {
    pub preview: &'a str,
    pub store_name: &'a str,
    pub store_address: Option<&'a str>,
    pub brand: J<'a>,
    pub unsubscribe: Option<&'a str>,
    pub footer_note: &'a str,
    pub internal: bool,
    pub bare: bool,
}

/// `EmailLayout`: the whole document.
pub fn layout(s: &Shell, children: Vec<Node>) -> String {
    let mut card = Vec::new();
    if !s.bare {
        card.push(header(s.store_name, s.brand, !s.internal));
    }
    card.extend(children);
    if !s.internal && !s.bare {
        card.push(help_box(s.brand));
    }
    if !s.bare {
        card.push(footer(s.brand, s.store_address, s.footer_note, s.unsubscribe, !s.internal));
    }
    let body_style = st! {"backgroundColor" => theme::PANEL, "margin" => 0, "padding" => "32px 12px", "fontFamily" => theme::FONT, "color" => theme::INK};
    let c = container(
        st! {"maxWidth" => "620px", "width" => "100%", "tableLayout" => "fixed", "margin" => "0 auto", "backgroundColor" => theme::PAGE, "borderRadius" => "10px", "overflow" => "hidden"},
        card,
    );
    document(vec![el("style").text(RESPONSIVE).n()], vec![preview(s.preview)], body_style, vec![c])
}

pub fn header(store: &str, brand: J, menu: bool) -> Node {
    let shop = brand.k("shopUrl").s();
    let logo = brand.k("logoUrl").st();
    let w = brand.k("logoWidth").n().unwrap_or(150.0).max(60.0).min(220.0);
    let links: Vec<(&str, String)> = match shop {
        Some(s) if !s.is_empty() => vec![(Labels::SHOP, s.to_string()), (Labels::TRACK, format!("{s}/track-order")), (Labels::CONTACT, format!("{s}/pages/contact"))],
        _ => vec![],
    };
    let top = match logo {
        Some(l) => link(
            p("href", shop),
            None,
            vec![img(OMap::new(), store.into(), l.into(), SV::N(w), SV::U, Some(st! {"margin" => "0 auto", "maxWidth" => "100%", "height" => "auto"}))],
        ),
        None => text(st! {"margin" => 0, "fontSize" => "22px", "fontWeight" => 700, "letterSpacing" => "0.16em", "textTransform" => "uppercase", "color" => theme::INK}, vec![t(store)]),
    };
    let menu_links = if menu {
        links.iter().map(|(l, u)| link(href(u), Some(st! {"color" => theme::BODY, "textDecoration" => "none", "margin" => "0 12px"}), vec![t(*l)])).collect()
    } else {
        vec![]
    };
    section(
        cls("k-pad"),
        Some(st! {"padding" => "40px 48px 0", "textAlign" => "center"}),
        vec![top, text(st! {"margin" => 0, "padding" => "18px 0 18px", "borderBottom" => format!("1px solid {}", theme::BORDER), "fontSize" => "14px", "lineHeight" => "18px"}, menu_links)],
    )
}

pub fn help_box(brand: J) -> Node {
    let phone = brand.k("supportPhone").st();
    let wa = whatsapp_link(brand.k("supportPhone").s());
    let help_extra = phone.map(|ph| format!(", or WhatsApp {ph}")).unwrap_or_default();
    let mut cols = vec![column(
        cls("k-stack"),
        Some(st! {"padding" => "18px 0 18px 22px"}),
        vec![
            text(st! {"margin" => 0, "fontSize" => "16px", "lineHeight" => "22px", "color" => theme::INK}, vec![t(Labels::HELP_TITLE)]),
            text(st! {"margin" => "2px 0 0", "fontSize" => "13px", "lineHeight" => "18px", "color" => theme::BODY}, vec![t(Labels::HELP_BODY), t(help_extra)]),
        ],
    )];
    if let Some(wa) = wa {
        cols.push(column(
            cls("k-stack"),
            Some(st! {"width" => "140px", "padding" => "18px 22px", "textAlign" => "right"}),
            vec![link(
                href(&wa),
                Some(st! {"display" => "inline-block", "padding" => "7px 14px", "border" => format!("1px solid {}", theme::INK), "borderRadius" => "4px", "backgroundColor" => theme::PAGE, "fontSize" => "13px", "fontWeight" => 700, "color" => theme::INK, "textDecoration" => "none"}),
                vec![t(Labels::WHATSAPP_US)],
            )],
        ));
    }
    section(cls("k-pad"), Some(st! {"padding" => "36px 48px 0"}), vec![row(OMap::new(), Some(st! {"backgroundColor" => theme::SOFT, "borderRadius" => "8px"}), cols)])
}

const ICON_ORDER: [&str; 5] = ["instagram", "youtube", "whatsapp", "x", "twitter"];

/// `socialLinks(brand)`.
pub fn social_links(brand: J) -> Vec<(String, String)> {
    let mut listed: Vec<(String, String)> = brand
        .k("social")
        .arr()
        .iter()
        .filter_map(|s| {
            let u = j(s).k("url").t();
            let ok = u.len() >= 7 && (u[..7].eq_ignore_ascii_case("http://") || (u.len() >= 8 && u[..8].eq_ignore_ascii_case("https://")));
            ok.then(|| (j(s).k("platform").t(), u))
        })
        .collect();
    if let Some(wa) = whatsapp_link(brand.k("supportPhone").s()) {
        if !listed.iter().any(|(p, _)| p == "whatsapp") {
            listed.push(("whatsapp".into(), wa));
        }
    }
    let rank = |p: &str| ICON_ORDER.iter().position(|x| *x == p).unwrap_or(ICON_ORDER.len());
    listed.sort_by_key(|(p, _)| rank(p));
    listed.truncate(6);
    listed
}

pub fn social_row(brand: J, links: &[(String, String)]) -> Node {
    if links.is_empty() {
        return Node::None;
    }
    let cols = links
        .iter()
        .map(|(plat, url)| {
            let icon = match plat.as_str() {
                "instagram" => Some("instagram"),
                "youtube" => Some("youtube"),
                "whatsapp" => Some("whatsapp"),
                "x" | "twitter" => Some("x"),
                _ => None,
            };
            let src = icon.and_then(|i| email_asset(brand.k("shopUrl").s(), i));
            let inner = match src {
                Some(src) => img(OMap::new(), plat.into(), src.into(), "34".into(), "34".into(), Some(st! {"display" => "block"})),
                None => el("span")
                    .s(st! {"display" => "inline-block", "width" => "34px", "height" => "34px", "lineHeight" => "34px", "borderRadius" => "17px", "backgroundColor" => theme::INK, "color" => "#ffffff", "fontSize" => "11px", "fontWeight" => 700, "textAlign" => "center"})
                    .text(super::js::uslice(plat, 0, 2).to_uppercase())
                    .n(),
            };
            column(OMap::new(), Some(st! {"padding" => "0 4px"}), vec![link(href(url), Some(st! {"textDecoration" => "none"}), vec![inner])])
        })
        .collect();
    row(OMap::new(), Some(st! {"width" => "auto", "margin" => "0 auto 16px"}), cols)
}

pub fn footer(brand: J, store_address: Option<&str>, note: &str, unsubscribe: Option<&str>, show_social: bool) -> Node {
    let social = if show_social { social_links(brand) } else { vec![] };
    let address = match brand.k("address").s() {
        Some(a) => Some(a.to_string()),
        None => store_address.map(str::to_string),
    };
    section(
        cls("k-pad"),
        Some(st! {"marginTop" => "36px", "backgroundColor" => theme::SOFT, "borderTop" => format!("1px solid {}", theme::HAIRLINE), "padding" => "28px 48px 30px", "textAlign" => "center"}),
        vec![
            if social.is_empty() { Node::None } else { social_row(brand, &social) },
            text(st! {"margin" => "0 0 6px", "fontSize" => "13px", "lineHeight" => "19px", "color" => theme::BODY}, vec![t(note)]),
            match address.filter(|a| !a.is_empty()) {
                Some(a) => text(st! {"margin" => "0 0 4px", "fontSize" => "12px", "lineHeight" => "18px", "color" => theme::MUTED}, vec![t(a)]),
                None => Node::None,
            },
            match unsubscribe.filter(|u| !u.is_empty()) {
                Some(u) => text(st! {"margin" => "0 0 4px", "fontSize" => "12px"}, vec![link(href(u), Some(st! {"color" => theme::MUTED}), vec![t(Labels::UNSUBSCRIBE)])]),
                None => Node::None,
            },
        ],
    )
}

// ---- components.tsx ----

/// `Intro`.
pub fn intro(eyebrow: &str, heading: &str, lead: Option<&str>, accent: &str, children: Vec<Node>) -> Node {
    let big = ulen(heading) > 34;
    let mut kids = vec![];
    if !eyebrow.is_empty() {
        kids.push(text(st! {"margin" => "0 0 12px", "fontSize" => "11px", "lineHeight" => "16px", "letterSpacing" => "0.2em", "textTransform" => "uppercase", "color" => accent}, vec![t(eyebrow)]));
    }
    kids.push(super::html::text_p(
        cls("k-title"),
        Some(st! {"margin" => "0 0 10px", "fontSize" => if big { "34px" } else { "40px" }, "lineHeight" => if big { "40px" } else { "46px" }, "fontWeight" => 400, "color" => theme::INK}),
        vec![t(heading)],
    ));
    if let Some(l) = lead.filter(|l| !l.is_empty()) {
        kids.push(text(st! {"margin" => "0 0 6px", "fontSize" => "17px", "lineHeight" => "24px", "fontStyle" => "italic", "color" => theme::BODY}, vec![t(l)]));
    }
    kids.push(frag(children));
    section(cls("k-pad"), Some(st! {"padding" => "32px 48px 0", "textAlign" => "center"}), kids)
}

/// `Body` (a centred paragraph that keeps line breaks).
pub fn body_text(children: Vec<Node>, align: &str) -> Node {
    text(
        st! {"fontSize" => "15px", "lineHeight" => "23px", "color" => theme::BODY, "margin" => "10px 0 0", "textAlign" => align, "whiteSpace" => "pre-line", "wordBreak" => "break-word", "overflowWrap" => "anywhere"},
        children,
    )
}

/// `PrimaryButton`.
pub fn primary_button(url: &str, label: &str) -> Node {
    section(
        OMap::new(),
        Some(st! {"padding" => "28px 24px 0", "textAlign" => "center"}),
        vec![rbutton(
            url,
            st! {"backgroundColor" => theme::BUTTON, "color" => theme::ON_BUTTON, "fontSize" => "16px", "padding" => "13px 28px", "borderRadius" => "4px", "textDecoration" => "none", "display" => "inline-block", "textAlign" => "center"},
            vec![t(label), t("\u{a0}\u{a0}→")],
        )],
    )
}

/// `DividerLabel`.
pub fn divider_label(label: &str) -> Node {
    let rule = || {
        el("td")
            .s(st! {"width" => "50%", "verticalAlign" => "middle"})
            .kid(el("div").s(st! {"borderTop" => format!("1px solid {}", theme::BORDER), "fontSize" => "1px", "lineHeight" => "1px"}).text("\u{a0}").n())
            .n()
    };
    section(
        cls("k-pad"),
        Some(st! {"padding" => "36px 48px 0"}),
        vec![el("table")
            .a("role", "presentation")
            .a("width", "100%")
            .a("cellPadding", 0)
            .a("cellSpacing", 0)
            .kid(
                el("tbody")
                    .kid(
                        el("tr")
                            .kids(vec![
                                rule(),
                                el("td")
                                    .s(st! {"padding" => "0 14px", "whiteSpace" => "nowrap", "fontSize" => "11px", "letterSpacing" => "0.2em", "textTransform" => "uppercase", "color" => theme::INK, "fontFamily" => theme::FONT})
                                    .text(label)
                                    .n(),
                                rule(),
                            ])
                            .n(),
                    )
                    .n(),
            )
            .n()],
    )
}

/// `LinkLine`.
pub fn link_line(label: &str, url: &str) -> Node {
    text(
        st! {"fontSize" => "14px", "lineHeight" => "22px", "margin" => "0 0 6px", "textAlign" => "center", "wordBreak" => "break-word", "overflowWrap" => "anywhere"},
        vec![link(href(url), Some(st! {"color" => theme::INK, "fontWeight" => 600, "textDecoration" => "underline"}), vec![t(label)])],
    )
}

// ---- items-panel.tsx ----

fn money_row(label: &str, amount: &str, style: &Style) -> Node {
    row(
        OMap::new(),
        None,
        vec![
            column(OMap::new(), None, vec![text(style.clone(), vec![t(label)])]),
            column(OMap::new(), Some(st! {"textAlign" => "right"}), vec![text(style.clone(), vec![t(amount)])]),
        ],
    )
}

/// `ItemsPanel` from an items block (`{ title, lines, totalHeading, totalLabel, subtotal, … }`).
pub fn items_panel(b: J) -> Node {
    let lines = b.k("lines").arr();
    if lines.is_empty() {
        return Node::None;
    }
    let row_text = st! {"margin" => "0 0 7px", "fontSize" => "15px", "lineHeight" => "20px", "color" => theme::BODY};
    let mut kids: Vec<Node> = lines
        .iter()
        .enumerate()
        .map(|(i, line)| {
            let l = j(line);
            let title = l.k("title").t();
            let (name, variant) = match title.find(" / ") {
                Some(at) => (title[..at].to_string(), Some(title[at + 3..].to_string())),
                None => (title.clone(), None),
            };
            let image = l.k("imageUrl").st().map(|u| img(OMap::new(), name.clone().into(), u.into(), "66".into(), "66".into(), Some(st! {"margin" => "4px auto", "objectFit" => "contain"})));
            row(
                OMap::new(),
                Some(st! {"borderTop" => if i == 0 { "none".to_string() } else { format!("1px solid {}", theme::HAIRLINE) }}),
                vec![
                    column(
                        OMap::new(),
                        Some(st! {"width" => "94px", "padding" => "12px 0", "verticalAlign" => "top"}),
                        vec![el("div")
                            .s(st! {"width" => "74px", "height" => "74px", "border" => format!("1px solid {}", theme::BORDER), "borderRadius" => "6px", "backgroundColor" => "#ffffff", "textAlign" => "center", "overflow" => "hidden"})
                            .kid(image.unwrap_or(Node::None))
                            .n()],
                    ),
                    column(
                        OMap::new(),
                        Some(st! {"padding" => "16px 8px 12px 0", "verticalAlign" => "top"}),
                        vec![
                            text(st! {"margin" => 0, "fontSize" => "15px", "lineHeight" => "20px", "fontWeight" => 700, "color" => theme::INK}, vec![t(name.clone())]),
                            match variant.filter(|v| !v.is_empty()) {
                                Some(v) => text(st! {"margin" => "2px 0 0", "fontSize" => "13px", "lineHeight" => "18px", "color" => theme::BODY}, vec![t(v)]),
                                None => Node::None,
                            },
                            text(st! {"margin" => "2px 0 0", "fontSize" => "13px", "lineHeight" => "18px", "fontStyle" => "italic", "color" => theme::MUTED}, vec![t(format!("Qty {}", l.k("quantity").t()))]),
                            match l.k("note").st() {
                                Some(n) => text(st! {"margin" => "6px 0 0", "fontSize" => "12.5px", "lineHeight" => "18px", "color" => theme::MUTED, "whiteSpace" => "pre-line"}, vec![t(n)]),
                                None => Node::None,
                            },
                        ],
                    ),
                    column(
                        OMap::new(),
                        Some(st! {"width" => "110px", "padding" => "16px 0 12px", "verticalAlign" => "top", "textAlign" => "right"}),
                        vec![text(st! {"margin" => 0, "fontSize" => "15px", "lineHeight" => "20px", "color" => theme::INK}, vec![t(l.k("priceLabel").t())])],
                    ),
                ],
            )
        })
        .collect();
    if let Some(total) = b.k("totalLabel").st() {
        let tl = |k: &str| {
            let r = b.k(k);
            if r.truthy() {
                money_row(&r.k("label").t(), &r.k("amount").t(), &row_text)
            } else {
                Node::None
            }
        };
        let tax = b.k("taxBreakdown").arr();
        let after = b.k("afterTotal").arr();
        let mut inner = vec![money_row(&b.k("totalHeading").t(), total, &st! {"margin" => 0, "fontSize" => "22px", "lineHeight" => "28px", "color" => theme::INK})];
        if !tax.is_empty() {
            let joined = tax.iter().map(|x| format!("{} {}", j(x).k("label").t(), j(x).k("amount").t())).collect::<Vec<_>>().join(" · ");
            inner.push(text(st! {"margin" => "6px 0 0", "fontSize" => "12.5px", "fontStyle" => "italic", "color" => theme::MUTED}, vec![t("Includes GST: "), t(joined)]));
        }
        let n = after.len();
        for (i, r) in after.iter().enumerate() {
            let last = i == n - 1;
            inner.push(money_row(
                &j(r).k("label").t(),
                &j(r).k("amount").t(),
                &st! {"margin" => if i == 0 { "12px 0 0" } else { "6px 0 0" }, "fontSize" => if last { "17px" } else { "14px" }, "lineHeight" => "20px", "color" => if last { theme::INK } else { theme::BODY }},
            ));
        }
        kids.push(section(
            OMap::new(),
            Some(st! {"paddingTop" => "16px"}),
            vec![tl("subtotal"), tl("discount"), tl("shipping"), section(OMap::new(), Some(st! {"borderTop" => format!("1px solid {}", theme::INK), "marginTop" => "8px", "paddingTop" => "18px"}), inner)],
        ));
    }
    frag(vec![divider_label(&b.k("title").t()), section(cls("k-pad"), Some(st! {"padding" => "12px 48px 0"}), kids)])
}

// ---- blocks ----

fn tone(tone: &str, accent: &str) -> (String, String) {
    match tone {
        "good" => (theme::GOOD.into(), theme::GOOD_BG.into()),
        "bad" => (theme::BAD.into(), theme::BAD_BG.into()),
        "neutral" => (theme::BODY.into(), theme::SOFT.into()),
        _ => (accent.into(), "#f5f1fe".into()),
    }
}

fn caps() -> Style {
    st! {"margin" => 0, "fontSize" => "10px", "lineHeight" => "14px", "letterSpacing" => "0.2em", "textTransform" => "uppercase", "color" => theme::MUTED}
}

fn pct(n: usize) -> String {
    format!("{}%", num(100.0 / n as f64))
}

fn pad(children: Vec<Node>) -> Node {
    section(cls("k-pad"), Some(st! {"padding" => "24px 48px 0"}), children)
}

fn opt_text(v: J, style: Style) -> Node {
    match v.st() {
        Some(s) => text(style, vec![t(s)]),
        None => Node::None,
    }
}

fn notice(b: J, accent: &str) -> Node {
    let (ink, bg) = tone(&b.k("tone").t(), accent);
    section(
        OMap::new(),
        Some(st! {"backgroundColor" => bg, "borderLeft" => format!("3px solid {ink}"), "padding" => "16px 20px"}),
        vec![
            text(st! {"margin" => 0, "fontSize" => "16px", "lineHeight" => "22px", "color" => theme::INK}, vec![t(b.k("title").t())]),
            opt_text(b.k("body"), st! {"margin" => "4px 0 0", "fontSize" => "13.5px", "lineHeight" => "20px", "color" => theme::BODY, "whiteSpace" => "pre-line"}),
            when(b.k("link").truthy(), || {
                text(
                    st! {"margin" => "6px 0 0", "fontSize" => "13.5px"},
                    vec![link(href(&b.k("link").k("url").t()), Some(st! {"color" => ink.clone(), "fontWeight" => 700, "textDecoration" => "underline"}), vec![t(b.k("link").k("label").t()), t(" →")])],
                )
            }),
        ],
    )
}

fn status(b: J, accent: &str) -> Node {
    let tn = b.k("tone").t();
    let (ink, bg) = tone(&tn, accent);
    let icon = match tn.as_str() {
        "good" => "✓",
        "bad" => "!",
        "accent" | "neutral" => "i",
        _ => "",
    };
    let icon_node = if icon.is_empty() { Node::None } else { t(icon) };
    row(
        OMap::new(),
        Some(st! {"backgroundColor" => bg, "borderRadius" => "8px"}),
        vec![
            column(
                OMap::new(),
                Some(st! {"width" => "64px", "padding" => "16px 0 16px 18px", "verticalAlign" => "middle"}),
                vec![el("div")
                    .s(st! {"width" => "34px", "height" => "34px", "lineHeight" => "34px", "borderRadius" => "17px", "backgroundColor" => ink, "color" => "#ffffff", "fontSize" => "18px", "fontWeight" => 700, "textAlign" => "center"})
                    .kid(icon_node)
                    .n()],
            ),
            column(
                OMap::new(),
                Some(st! {"padding" => "16px 18px 16px 0", "verticalAlign" => "middle"}),
                vec![
                    text(st! {"margin" => 0, "fontSize" => "16px", "lineHeight" => "22px", "color" => theme::INK}, vec![t(b.k("title").t())]),
                    opt_text(b.k("body"), st! {"margin" => "2px 0 0", "fontSize" => "13px", "lineHeight" => "18px", "color" => theme::BODY}),
                ],
            ),
        ],
    )
}

fn facts(b: J) -> Node {
    let rows = b.k("rows").arr();
    if b.k("look").is("soft") {
        let kids = rows
            .iter()
            .enumerate()
            .map(|(i, r)| {
                section(
                    OMap::new(),
                    Some(st! {"paddingTop" => if i == 0 { SV::N(0.0) } else { "12px".into() }}),
                    vec![
                        text(caps(), vec![t(j(r).k("label").t())]),
                        text(st! {"margin" => "2px 0 0", "fontSize" => "14px", "lineHeight" => "20px", "color" => theme::INK, "whiteSpace" => "pre-line"}, vec![t(j(r).k("value").t())]),
                    ],
                )
            })
            .collect();
        return section(OMap::new(), Some(st! {"backgroundColor" => theme::SOFT, "borderRadius" => "8px", "padding" => "16px 20px"}), kids);
    }
    let kids = rows
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let r = j(r);
            let strong = r.k("strong").truthy();
            row(
                OMap::new(),
                Some(st! {"borderTop" => if i == 0 { "none".to_string() } else { format!("1px solid {}", theme::HAIRLINE) }}),
                vec![
                    column(OMap::new(), Some(st! {"padding" => "12px 0"}), vec![text(st! {"margin" => 0, "fontSize" => "14px", "lineHeight" => "20px", "color" => theme::BODY}, vec![t(r.k("label").t())])]),
                    column(
                        OMap::new(),
                        Some(st! {"padding" => "12px 0", "textAlign" => "right"}),
                        vec![text(st! {"margin" => 0, "fontSize" => if strong { "15px" } else { "14px" }, "lineHeight" => "20px", "fontWeight" => if strong { 700 } else { 400 }, "color" => theme::INK}, vec![t(r.k("value").t())])],
                    ),
                ],
            )
        })
        .collect();
    section(OMap::new(), Some(st! {"border" => format!("1px solid {}", theme::BORDER), "borderRadius" => "10px", "padding" => "4px 20px"}), kids)
}

fn stats(b: J, accent: &str) -> Node {
    let items = b.k("items").arr();
    let n = items.len();
    let mut cols = vec![];
    for (i, s) in items.iter().enumerate() {
        let s = j(s);
        let (ink, bg) = tone(&s.k("tone").t_or("neutral"), accent);
        if i > 0 {
            cols.push(column(cls("k-gap"), Some(st! {"width" => "12px", "minWidth" => "12px", "fontSize" => "1px", "lineHeight" => "1px"}), vec![t("\u{a0}")]));
        }
        cols.push(column(
            cls("k-stack").set("valign", "top"),
            Some(st! {"width" => pct(n), "height" => "100%", "backgroundColor" => bg, "borderRadius" => "8px", "padding" => "14px 18px", "boxSizing" => "border-box", "verticalAlign" => "top"}),
            vec![
                text(st! {"margin" => 0, "fontSize" => "12.5px", "fontStyle" => "italic", "color" => if s.k("tone").truthy() { ink } else { theme::MUTED.to_string() }}, vec![t(s.k("label").t())]),
                text(st! {"margin" => "2px 0 0", "fontSize" => "22px", "lineHeight" => "28px", "color" => theme::INK}, vec![t(s.k("value").t())]),
            ],
        ));
    }
    row(OMap::new(), Some(st! {"height" => "100%"}), cols)
}

fn columns(b: J, accent: &str) -> Node {
    let items = b.k("items").arr();
    let n = items.len();
    row(
        OMap::new(),
        None,
        items
            .iter()
            .map(|f| {
                let f = j(f);
                let mut kids = vec![text(st! {"margin" => "0 0 3px", "fontSize" => "13px", "fontStyle" => "italic", "color" => accent}, vec![t(f.k("label").t())])];
                for l in f.k("lines").arr() {
                    kids.push(text(st! {"margin" => 0, "fontSize" => "14px", "lineHeight" => "20px", "color" => theme::INK}, vec![t(super::js::tstr(l))]));
                }
                column(cls("k-stack"), Some(st! {"width" => pct(n), "verticalAlign" => "top", "paddingBottom" => "12px"}), kids)
            })
            .collect(),
    )
}

fn quote(b: J, accent: &str) -> Node {
    let (ink, bg) = tone(&b.k("tone").t_or("neutral"), accent);
    section(
        OMap::new(),
        Some(st! {"backgroundColor" => bg, "borderRadius" => "8px", "padding" => "14px 18px"}),
        vec![
            text(caps().set("color", if b.k("tone").truthy() { ink } else { theme::MUTED.to_string() }), vec![t(b.k("label").t())]),
            text(st! {"margin" => "4px 0 0", "fontSize" => "15px", "lineHeight" => "22px", "fontStyle" => "italic", "color" => theme::INK, "whiteSpace" => "pre-line"}, vec![t("“"), t(b.k("text").t()), t("”")]),
        ],
    )
}

fn code(b: J, accent: &str) -> Node {
    section(
        OMap::new(),
        Some(st! {"backgroundColor" => "#f5f1fe", "border" => "1px dashed #d8ccfb", "borderRadius" => "8px", "padding" => "26px 20px 22px", "textAlign" => "center"}),
        vec![
            text(st! {"margin" => 0, "fontSize" => "44px", "lineHeight" => "52px", "fontWeight" => 700, "letterSpacing" => "14px", "color" => theme::INK}, vec![t(b.k("code").t())]),
            when(b.k("copy").truthy(), || {
                rbutton(
                    &b.k("copy").k("url").t(),
                    st! {"marginTop" => "14px", "backgroundColor" => accent, "color" => "#ffffff", "fontSize" => "15px", "fontWeight" => 700, "padding" => "9px 20px", "borderRadius" => "999px", "textDecoration" => "none"},
                    vec![t(b.k("copy").k("label").t())],
                )
            }),
            opt_text(b.k("expires"), st! {"margin" => "10px 0 0", "fontSize" => "13px", "fontStyle" => "italic", "color" => accent}),
        ],
    )
}

fn coupon(b: J, accent: &str) -> Node {
    let mut cols = vec![column(
        OMap::new(),
        Some(st! {"padding" => "18px 0 18px 20px", "verticalAlign" => "middle"}),
        vec![
            text(caps().set("color", accent), vec![t(b.k("label").t())]),
            text(st! {"margin" => "4px 0 0", "fontSize" => "24px", "lineHeight" => "30px", "fontWeight" => 700, "letterSpacing" => "3px", "color" => theme::INK}, vec![t(b.k("code").t())]),
            opt_text(b.k("note"), st! {"margin" => "4px 0 0", "fontSize" => "12.5px", "fontStyle" => "italic", "color" => theme::BODY}),
        ],
    )];
    if b.k("value").truthy() {
        cols.push(column(
            OMap::new(),
            Some(st! {"width" => "130px", "padding" => "18px 20px 18px 0", "textAlign" => "right", "verticalAlign" => "middle"}),
            vec![text(st! {"margin" => 0, "fontSize" => "32px", "lineHeight" => "36px", "color" => accent}, vec![t(b.k("value").t())]), opt_text(b.k("valueNote"), caps().set("color", accent))],
        ));
    }
    section(OMap::new(), Some(st! {"backgroundColor" => "#f5f1fe", "border" => format!("2px dashed {accent}"), "borderRadius" => "8px"}), vec![row(OMap::new(), None, cols)])
}

fn attachment(b: J, accent: &str) -> Node {
    let mut cols = vec![
        column(
            OMap::new(),
            Some(st! {"width" => "64px", "padding" => "14px 0 14px 16px", "verticalAlign" => "middle"}),
            vec![el("div")
                .s(st! {"width" => "40px", "height" => "40px", "lineHeight" => "40px", "borderRadius" => "6px", "backgroundColor" => theme::BAD_BG, "color" => theme::BAD, "fontSize" => "10px", "fontWeight" => 700, "textAlign" => "center"})
                .text(b.k("badge").t())
                .n()],
        ),
        column(
            OMap::new(),
            Some(st! {"padding" => "14px 8px", "verticalAlign" => "middle"}),
            vec![
                text(st! {"margin" => 0, "fontSize" => "14px", "lineHeight" => "20px", "fontWeight" => 700, "color" => theme::INK}, vec![t(b.k("name").t())]),
                opt_text(b.k("meta"), st! {"margin" => 0, "fontSize" => "12px", "fontStyle" => "italic", "color" => theme::MUTED}),
            ],
        ),
    ];
    if b.k("link").truthy() {
        cols.push(column(
            OMap::new(),
            Some(st! {"width" => "110px", "padding" => "14px 16px 14px 0", "textAlign" => "right", "verticalAlign" => "middle"}),
            vec![link(href(&b.k("link").k("url").t()), Some(st! {"fontSize" => "13px", "fontWeight" => 700, "color" => accent, "textDecoration" => "none"}), vec![t(b.k("link").k("label").t()), t(" →")])],
        ));
    }
    row(OMap::new(), Some(st! {"border" => format!("1px solid {}", theme::BORDER), "borderRadius" => "10px"}), cols)
}

fn products(b: J) -> Node {
    let items: Vec<&Value> = b.k("items").arr().iter().take(3).collect();
    let n = items.len();
    row(
        OMap::new(),
        None,
        items
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let p = j(p);
                let padding = if i == 0 { "0 6px 0 0" } else if i == n - 1 { "0 0 0 6px" } else { "0 3px" };
                column(
                    OMap::new(),
                    Some(st! {"width" => pct(n), "padding" => padding, "verticalAlign" => "top"}),
                    vec![link(
                        href(&p.k("url").t()),
                        Some(st! {"textDecoration" => "none"}),
                        vec![
                            el("div")
                                .s(st! {"border" => format!("1px solid {}", theme::BORDER), "borderRadius" => "6px", "backgroundColor" => "#ffffff", "textAlign" => "center", "padding" => "8px"})
                                .kid(match p.k("imageUrl").st() {
                                    Some(u) => img(OMap::new(), p.k("title").t().into(), u.into(), "140".into(), SV::U, Some(st! {"margin" => "0 auto", "maxWidth" => "100%", "height" => "auto"})),
                                    None => Node::None,
                                })
                                .n(),
                            text(st! {"margin" => "8px 0 0", "fontSize" => "13px", "lineHeight" => "18px", "fontWeight" => 700, "color" => theme::INK}, vec![t(p.k("title").t())]),
                            text(st! {"margin" => "2px 0 0", "fontSize" => "12.5px", "color" => theme::BODY}, vec![t(p.k("priceLabel").t())]),
                        ],
                    )],
                )
            })
            .collect(),
    )
}

fn product(b: J, accent: &str) -> Node {
    let name = text(st! {"margin" => 0, "fontSize" => "17px", "lineHeight" => "23px", "color" => theme::INK}, vec![t(b.k("title").t())]);
    let mut cols = vec![];
    if let Some(u) = b.k("imageUrl").st() {
        cols.push(column(
            OMap::new(),
            Some(st! {"width" => "96px", "padding" => "14px 0 14px 16px", "verticalAlign" => "middle"}),
            vec![img(OMap::new(), b.k("title").t().into(), u.into(), "76".into(), "76".into(), Some(st! {"display" => "block", "borderRadius" => "6px"}))],
        ));
    }
    cols.push(column(
        OMap::new(),
        Some(st! {"padding" => "16px 18px", "verticalAlign" => "middle"}),
        vec![
            opt_text(b.k("badge"), st! {"margin" => "0 0 4px", "fontSize" => "12px", "fontWeight" => 700, "color" => theme::GOOD}),
            match b.k("url").st() {
                Some(u) => link(href(u), Some(st! {"textDecoration" => "none", "color" => theme::INK}), vec![name]),
                None => name,
            },
            opt_text(b.k("note"), st! {"margin" => "2px 0 0", "fontSize" => "13px", "lineHeight" => "18px", "fontStyle" => "italic", "color" => accent}),
        ],
    ));
    row(OMap::new(), Some(st! {"border" => format!("1px solid {}", theme::BORDER), "borderRadius" => "10px"}), cols)
}

fn parcels(b: J, accent: &str) -> Node {
    let has_title = b.k("title").truthy();
    let mut kids = vec![];
    if has_title {
        kids.push(section(
            OMap::new(),
            Some(st! {"padding" => "14px 0 2px"}),
            vec![
                text(st! {"margin" => 0, "fontSize" => "16px", "lineHeight" => "22px", "color" => theme::INK}, vec![t(b.k("title").t())]),
                opt_text(b.k("note"), st! {"margin" => "2px 0 0", "fontSize" => "12.5px", "lineHeight" => "18px", "fontStyle" => "italic", "color" => theme::MUTED}),
            ],
        ));
    }
    for (i, p) in b.k("parcels").arr().iter().enumerate() {
        let p = j(p);
        let mut inner = vec![
            text(st! {"margin" => 0, "fontSize" => "15px", "lineHeight" => "20px", "fontWeight" => 700, "color" => theme::INK}, vec![t(p.k("heading").t())]),
            opt_text(p.k("when"), st! {"margin" => "2px 0 0", "fontSize" => "13px", "lineHeight" => "18px", "fontStyle" => "italic", "color" => accent}),
        ];
        for item in p.k("items").arr() {
            inner.push(text(st! {"margin" => "4px 0 0", "fontSize" => "14px", "lineHeight" => "20px", "color" => theme::BODY}, vec![t(super::js::tstr(item))]));
        }
        kids.push(section(OMap::new(), Some(st! {"padding" => "14px 0", "borderTop" => if i == 0 && !has_title { "none".to_string() } else { format!("1px solid {}", theme::HAIRLINE) }}), inner));
    }
    section(OMap::new(), Some(st! {"border" => format!("1px solid {}", theme::BORDER), "borderRadius" => "10px", "padding" => "4px 22px"}), kids)
}

fn place(label: &str, city: &str, note: J) -> Vec<Node> {
    vec![
        text(caps(), vec![t(label)]),
        text(st! {"margin" => "2px 0 0", "fontSize" => "21px", "lineHeight" => "26px", "color" => theme::INK}, vec![t(city)]),
        opt_text(note, st! {"margin" => 0, "fontSize" => "12px", "lineHeight" => "17px", "fontStyle" => "italic", "color" => theme::MUTED}),
    ]
}

fn ticket(b: J, accent: &str) -> Node {
    let progress = b.k("progress").t();
    let first = if progress == "waiting" { theme::BORDER } else { accent };
    let second = if progress == "done" { accent } else { theme::BORDER };
    let circle = if progress == "waiting" { theme::BORDER } else { accent };
    let dash = |c: &str| {
        el("td")
            .s(st! {"width" => "50%", "padding" => 0, "verticalAlign" => "middle"})
            .kid(el("div").s(st! {"borderTop" => format!("2px dashed {c}"), "fontSize" => "1px", "lineHeight" => "1px"}).text("\u{a0}").n())
            .n()
    };
    let vehicle = match b.k("vehicleSrc").st() {
        Some(src) => img(OMap::new(), "".into(), src.into(), "40".into(), "40".into(), Some(st! {"display" => "block"})),
        None => el("div").s(st! {"width" => "40px", "height" => "40px", "borderRadius" => "20px", "backgroundColor" => circle}).n(),
    };
    let route_table = el("table")
        .a("role", "presentation")
        .a("width", "100%")
        .a("cellPadding", 0)
        .a("cellSpacing", 0)
        .kid(el("tbody").kid(el("tr").kids(vec![dash(first), el("td").s(st! {"padding" => "0 8px", "width" => "40px"}).kid(vehicle).n(), dash(second)]).n()).n())
        .n();
    let meta = b.k("meta").arr();
    let n = meta.len();
    let labels = b.k("labels");
    section(
        OMap::new(),
        Some(st! {"border" => format!("1px solid {}", theme::BORDER), "borderRadius" => "10px"}),
        vec![
            row(
                OMap::new(),
                None,
                vec![
                    column(OMap::new(), Some(st! {"padding" => "22px 0 0 24px", "verticalAlign" => "top", "width" => "28%"}), vec![frag(place(&labels.k("from").t(), &b.k("from").t(), b.k("fromNote")))]),
                    column(
                        OMap::new(),
                        Some(st! {"padding" => "26px 8px 0", "verticalAlign" => "top", "textAlign" => "center"}),
                        vec![
                            route_table,
                            opt_text(b.k("via"), st! {"margin" => "6px 0 0", "fontSize" => "11px", "fontWeight" => 700, "color" => if progress == "waiting" { theme::MUTED } else { accent }}),
                        ],
                    ),
                    column(OMap::new(), Some(st! {"padding" => "22px 24px 0 0", "verticalAlign" => "top", "width" => "28%", "textAlign" => "right"}), vec![frag(place(&labels.k("to").t(), &b.k("to").t(), b.k("toNote")))]),
                ],
            ),
            row(
                OMap::new(),
                None,
                meta.iter()
                    .enumerate()
                    .map(|(i, m)| {
                        column(
                            OMap::new(),
                            Some(st! {"padding" => if i == 0 { "20px 8px 18px 24px" } else { "20px 8px 18px" }, "verticalAlign" => "top", "width" => pct(n)}),
                            vec![
                                text(caps(), vec![t(j(m).k("label").t())]),
                                text(st! {"margin" => "3px 0 0", "fontSize" => "15px", "lineHeight" => "20px", "fontWeight" => 700, "color" => theme::INK}, vec![t(j(m).k("value").t())]),
                            ],
                        )
                    })
                    .collect(),
            ),
            when(b.k("foot").truthy(), || {
                section(
                    OMap::new(),
                    Some(st! {"borderTop" => format!("1px dashed {}", theme::BORDER), "padding" => "16px 24px 18px"}),
                    vec![
                        text(st! {"margin" => 0, "fontSize" => "14px", "lineHeight" => "20px", "fontWeight" => 700, "color" => theme::INK}, vec![t(b.k("foot").k("line").t())]),
                        opt_text(b.k("foot").k("note"), st! {"margin" => "2px 0 0", "fontSize" => "12.5px", "lineHeight" => "18px", "fontStyle" => "italic", "color" => theme::MUTED}),
                    ],
                )
            }),
        ],
    )
}

fn whatsapp(b: J) -> Node {
    section(
        OMap::new(),
        Some(st! {"textAlign" => "center"}),
        vec![
            opt_text(b.k("note"), st! {"margin" => "0 0 10px", "fontSize" => "14px", "lineHeight" => "20px", "color" => theme::BODY}),
            link(
                href(&b.k("url").t()),
                Some(st! {"display" => "inline-block", "padding" => "9px 18px", "border" => "1.5px solid #25d366", "borderRadius" => "999px", "backgroundColor" => theme::PAGE, "fontSize" => "15px", "lineHeight" => "22px", "fontWeight" => 700, "color" => theme::INK, "textDecoration" => "none"}),
                vec![
                    match b.k("logoSrc").st() {
                        Some(src) => img(OMap::new(), "WhatsApp".into(), src.into(), "22".into(), "22".into(), Some(st! {"display" => "inline-block", "verticalAlign" => "middle", "margin" => "0 8px 0 0", "border" => 0})),
                        None => Node::None,
                    },
                    el("span").s(st! {"verticalAlign" => "middle"}).text(b.k("label").t()).n(),
                ],
            ),
        ],
    )
}

/// `Block`: one block.
pub fn block(v: &Value, accent: &str) -> Node {
    let b = j(v);
    let kind = b.k("kind").t();
    if (kind == "facts" && b.k("rows").len() == 0) || (kind == "stats" && b.k("items").len() == 0) {
        return Node::None;
    }
    match kind.as_str() {
        "ticket" => pad(vec![ticket(b, accent)]),
        "notice" => pad(vec![notice(b, accent)]),
        "status" => pad(vec![status(b, accent)]),
        "facts" => pad(vec![facts(b)]),
        "stats" => pad(vec![stats(b, accent)]),
        "columns" => pad(vec![columns(b, accent)]),
        "quote" => pad(vec![quote(b, accent)]),
        "code" => pad(vec![code(b, accent)]),
        "coupon" => pad(vec![coupon(b, accent)]),
        "attachment" => pad(vec![attachment(b, accent)]),
        "products" => pad(vec![products(b)]),
        "product" => pad(vec![product(b, accent)]),
        "parcels" => pad(vec![parcels(b, accent)]),
        "items" => items_panel(b),
        "button" => frag(vec![
            primary_button(&b.k("url").t(), &b.k("label").t()),
            when(b.k("secondary").truthy(), || {
                section(
                    OMap::new(),
                    Some(st! {"padding" => "12px 24px 0", "textAlign" => "center"}),
                    vec![link(href(&b.k("secondary").k("url").t()), Some(st! {"fontSize" => "14px", "color" => theme::BODY, "textDecoration" => "underline"}), vec![t(b.k("secondary").k("label").t())])],
                )
            }),
        ]),
        "links" => pad(b.k("items").arr().iter().map(|l| link_line(&j(l).k("label").t(), &j(l).k("url").t())).collect()),
        "whatsapp" => pad(vec![whatsapp(b)]),
        "divider" => divider_label(&b.k("label").t()),
        "text" => pad(vec![if b.k("muted").truthy() {
            text(st! {"margin" => 0, "fontSize" => "13.5px", "lineHeight" => "20px", "fontStyle" => "italic", "color" => theme::MUTED, "textAlign" => "center"}, vec![t(b.k("text").t())])
        } else {
            body_text(vec![t(b.k("text").t())], "center")
        }]),
        _ => Node::None,
    }
}

/// `BlockList`.
pub fn block_list(blocks: &[Value], accent: &str) -> Node {
    frag(blocks.iter().map(|b| block(b, accent)).collect())
}

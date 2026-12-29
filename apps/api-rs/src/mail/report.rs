//! The team's performance report (`PerformanceReportEmail`, emails/performance-report.tsx and
//! performance-report-parts.tsx): daily summary, weekly and monthly report when `d.report` is set.
use super::copy::{copy, report_plain_text};
use super::html::{column, container, document, el, img, link, row, section, st, t, text, Node, OMap, Style, SV};
use super::js::{j, num, trim, J};
use super::{squash, EmailBody};
use serde_json::Value;

mod c {
    pub const INK: &str = "#161615";
    pub const BODY: &str = "#55534d";
    pub const MUTED: &str = "#8a8882";
    pub const BORDER: &str = "#e8e6e1";
    pub const UP: &str = "#15803d";
    pub const UP_BG: &str = "#e8f5ec";
    pub const DOWN: &str = "#b42318";
    pub const DOWN_BG: &str = "#fdecea";
    pub const PURPLE: &str = "#6d28d9";
    pub const PURPLE_BG: &str = "#f7f4fe";
    pub const BAR: &str = "#e4e2dd";
    pub const TRACK: &str = "#f1efeb";
    pub const OTHER: &str = "#3a3a3a";
    pub const BAND: &str = "#141414";
    pub const LIGHT_BAND: &str = "#f6f5f2";
    pub const FOOTER: &str = "#f6f5f2";
}

const FONT: &str = "'Times New Roman', Times, Georgia, serif";
const BAR_MAX: f64 = 86.0;
const NET_SALES: &str = "Net sales";
const SOURCES: &str = "Where your buyers came from";
const ANALYTICS: &str = "Analytics";
const SETTINGS: &str = "Notification settings";
const FIGURES_NOTE: &str = "Figures count paid orders only. Turn it off in Account → Notifications.";

const RESPONSIVE: &str = "\n@media only screen and (max-width: 560px) {\n  .r-pad { padding-left: 20px !important; padding-right: 20px !important; }\n  .r-band { padding-left: 12px !important; padding-right: 12px !important; }\n  .r-title { font-size: 32px !important; line-height: 36px !important; }\n  .r-net { font-size: 44px !important; line-height: 48px !important; }\n}";

/// `text(s)`: margin 0 and the font first, then the style.
fn ts(s: Style) -> Style {
    st! {"margin" => 0, "fontFamily" => FONT}.spread(&s)
}

fn cls(c: &str) -> OMap {
    OMap::new().set("className", c)
}

fn round(x: f64) -> f64 {
    (x + 0.5).floor()
}

fn change_span(change: J, note: &str) -> Node {
    if !change.truthy() {
        return Node::None;
    }
    let up = change.k("up").truthy();
    el("span")
        .s(st! {"color" => if up { c::UP } else { c::DOWN }, "fontSize" => "12px"})
        .kids(vec![t(change.k("label").t()), t(if note.is_empty() { String::new() } else { format!(" {note}") })])
        .n()
}

fn change_pill(change: J) -> Node {
    let up = change.k("up").truthy();
    el("span")
        .s(st! {"backgroundColor" => if up { c::UP_BG } else { c::DOWN_BG }, "color" => if up { c::UP } else { c::DOWN }, "fontWeight" => 700, "borderRadius" => "20px", "padding" => "3px 10px", "marginRight" => "8px"})
        .text(change.k("label").t())
        .n()
}

fn nbsp_col(style: Style) -> Node {
    column(OMap::new(), Some(style), vec![t("\u{a0}")])
}

fn divider(label: &str) -> Node {
    row(
        OMap::new(),
        Some(st! {"margin" => "0 0 18px"}),
        vec![
            nbsp_col(st! {"borderBottom" => format!("1px solid {}", c::BORDER)}),
            column(OMap::new(), Some(st! {"width" => "1%", "whiteSpace" => "nowrap", "padding" => "0 14px"}), vec![text(ts(st! {"fontSize" => "11px", "letterSpacing" => "2.2px", "textTransform" => "uppercase"}), vec![t(label)])]),
            nbsp_col(st! {"borderBottom" => format!("1px solid {}", c::BORDER)}),
        ],
    )
}

fn block(top: u32, children: Vec<Node>) -> Node {
    section(cls("r-pad"), Some(st! {"padding" => format!("{top}px 40px 0")}), children)
}

fn bars(list: &[Value]) -> Node {
    let max = list.iter().map(|b| j(b).k("value").n().unwrap_or(f64::NAN)).fold(1.0_f64, |a, v| if v.is_nan() || a.is_nan() { f64::NAN } else { a.max(v) });
    row(
        OMap::new(),
        None,
        list.iter()
            .map(|b| {
                let b = j(b);
                let best = b.k("best").truthy();
                let h = round(b.k("value").n().unwrap_or(f64::NAN) / max * BAR_MAX).max(4.0);
                let label_style = |pad: &str| ts(st! {"fontSize" => "12px", "color" => if best { c::INK } else { c::MUTED }, "fontWeight" => if best { 700 } else { 400 }, pad => "6px"});
                column(
                    OMap::new(),
                    Some(st! {"verticalAlign" => "bottom", "textAlign" => "center", "padding" => "0 4px"}),
                    vec![
                        text(label_style("paddingBottom"), vec![t(b.k("valueLabel").t())]),
                        el("div")
                            .s(st! {"height" => format!("{}px", num(h)), "backgroundColor" => if best { c::PURPLE } else { c::BAR }, "borderRadius" => "3px 3px 0 0", "lineHeight" => "1px", "fontSize" => "1px"})
                            .text("\u{a0}")
                            .n(),
                        text(label_style("paddingTop"), vec![t(b.k("label").t())]),
                    ],
                )
            })
            .collect(),
    )
}

fn stats(r: J) -> Vec<Node> {
    let all = r.k("stats").arr();
    let vs = r.k("vsLabel").t();
    all.chunks(3)
        .enumerate()
        .map(|(ri, chunk)| {
            row(
                OMap::new(),
                Some(if ri > 0 { st! {"borderTop" => format!("1px solid {}", c::BORDER)} } else { OMap::new() }),
                chunk
                    .iter()
                    .enumerate()
                    .map(|(ci, s)| {
                        let s = j(s);
                        column(
                            OMap::new(),
                            Some(st! {"width" => "33.3%", "verticalAlign" => "top", "padding" => format!("18px 0 18px {}px", if ci > 0 { 18 } else { 0 }), "borderLeft" => if ci > 0 { format!("1px solid {}", c::BORDER) } else { "none".into() }}),
                            vec![
                                text(ts(st! {"fontSize" => "14px", "fontStyle" => "italic", "color" => c::PURPLE}), vec![t(s.k("label").t())]),
                                text(ts(st! {"fontSize" => "28px", "lineHeight" => "34px", "color" => c::INK}), vec![t(s.k("value").t())]),
                                text(ts(st! {"fontSize" => "12px"}), vec![change_span(s.k("change"), &vs)]),
                            ],
                        )
                    })
                    .collect(),
            )
        })
        .collect()
}

fn history(items: &[Value]) -> Node {
    let n = items.len();
    row(
        OMap::new(),
        None,
        items
            .iter()
            .enumerate()
            .map(|(i, h)| {
                let h = j(h);
                let now = i == n - 1;
                column(
                    OMap::new(),
                    Some(st! {"textAlign" => "center", "padding" => "12px 2px", "borderTop" => if now { format!("3px solid {}", c::PURPLE) } else { format!("1px solid {}", c::BORDER) }}),
                    vec![
                        text(ts(st! {"fontSize" => "12px", "color" => if now { c::PURPLE } else { c::MUTED }, "fontWeight" => if now { 700 } else { 400 }}), vec![t(h.k("label").t())]),
                        text(ts(st! {"fontSize" => "18px", "color" => c::INK, "fontWeight" => if now { 700 } else { 400 }}), vec![t(h.k("value").t())]),
                    ],
                )
            })
            .collect(),
    )
}

fn sellers(list: &[Value]) -> Vec<Node> {
    list.iter()
        .enumerate()
        .map(|(i, s)| {
            let s = j(s);
            let pic = match s.k("imageUrl").st() {
                Some(src) => img(OMap::new(), "".into(), src.into(), SV::N(76.0), SV::N(76.0), Some(st! {"border" => "1px solid #e6e6e3", "borderRadius" => "6px", "objectFit" => "contain", "backgroundColor" => "#ffffff"})),
                None => el("div").s(st! {"width" => "76px", "height" => "76px", "borderRadius" => "6px", "backgroundColor" => c::TRACK}).n(),
            };
            row(
                OMap::new(),
                Some(if i > 0 { st! {"borderTop" => "1px solid #f0eeea"} } else { OMap::new() }),
                vec![
                    column(OMap::new(), Some(st! {"width" => "30px", "padding" => "14px 0", "verticalAlign" => "middle"}), vec![text(ts(st! {"fontSize" => "30px", "fontStyle" => "italic", "color" => c::PURPLE}), vec![t((i + 1).to_string())])]),
                    column(OMap::new(), Some(st! {"width" => "92px", "padding" => "14px 0", "verticalAlign" => "middle"}), vec![pic]),
                    column(
                        OMap::new(),
                        Some(st! {"padding" => "14px 12px 14px 0", "verticalAlign" => "middle"}),
                        vec![
                            text(ts(st! {"fontSize" => "16px", "fontWeight" => 700, "color" => c::INK}), vec![t(s.k("title").t())]),
                            if s.k("detail").truthy() { text(ts(st! {"fontSize" => "14px", "color" => c::BODY}), vec![t(s.k("detail").t())]) } else { Node::None },
                            text(ts(st! {"fontSize" => "14px", "fontStyle" => "italic", "color" => c::MUTED}), vec![t(s.k("soldLabel").t())]),
                        ],
                    ),
                    column(OMap::new(), Some(st! {"padding" => "14px 0", "verticalAlign" => "middle", "textAlign" => "right"}), vec![text(ts(st! {"fontSize" => "17px", "color" => c::INK, "whiteSpace" => "nowrap"}), vec![t(s.k("amountLabel").t())])]),
                ],
            )
        })
        .collect()
}

fn sources(list: &[Value]) -> Vec<Node> {
    let top = list.iter().map(|s| j(s).k("percent").n().unwrap_or(f64::NAN)).fold(1.0_f64, |a, v| if v.is_nan() || a.is_nan() { f64::NAN } else { a.max(v) });
    list.iter()
        .enumerate()
        .map(|(i, s)| {
            let s = j(s);
            let w = round(s.k("percent").n().unwrap_or(f64::NAN) / top * 92.0).max(2.0);
            row(
                OMap::new(),
                None,
                vec![
                    column(OMap::new(), Some(st! {"width" => "96px", "padding" => "0 0 14px"}), vec![text(ts(st! {"fontSize" => "15px", "color" => c::BODY}), vec![t(s.k("label").t())])]),
                    column(
                        OMap::new(),
                        Some(st! {"padding" => "0 14px 14px 0"}),
                        vec![el("div")
                            .s(st! {"backgroundColor" => c::TRACK, "borderRadius" => "5px", "height" => "10px"})
                            .kid(
                                el("div")
                                    .s(st! {"width" => format!("{}%", num(w)), "height" => "10px", "borderRadius" => "5px", "backgroundColor" => if i > 0 { c::OTHER } else { c::PURPLE }, "fontSize" => "1px", "lineHeight" => "1px"})
                                    .text("\u{a0}")
                                    .n(),
                            )
                            .n()],
                    ),
                    column(OMap::new(), Some(st! {"width" => "44px", "padding" => "0 0 14px", "textAlign" => "right"}), vec![text(ts(st! {"fontSize" => "15px", "fontWeight" => 700, "color" => c::INK}), vec![t(s.k("percent").t()), t("%")])]),
                ],
            )
        })
        .collect()
}

fn todos(r: J) -> Node {
    let mut kids = vec![text(ts(st! {"fontSize" => "19px", "color" => c::INK, "paddingBottom" => "14px"}), vec![t(r.k("todoTitle").t())])];
    for x in r.k("todos").arr() {
        let x = j(x);
        kids.push(row(
            OMap::new(),
            None,
            vec![
                column(
                    OMap::new(),
                    Some(st! {"width" => "44px", "verticalAlign" => "top", "paddingBottom" => "14px"}),
                    vec![text(ts(st! {"width" => "32px", "height" => "32px", "lineHeight" => "32px", "borderRadius" => "16px", "backgroundColor" => "#ffffff", "textAlign" => "center", "fontSize" => "14px"}), vec![t(x.k("icon").t())])],
                ),
                column(
                    OMap::new(),
                    Some(st! {"verticalAlign" => "top", "paddingBottom" => "14px"}),
                    vec![text(
                        ts(st! {"fontSize" => "15px", "lineHeight" => "21px", "color" => c::BODY}),
                        vec![
                            t(x.k("text").t()),
                            el("br").n(),
                            link(OMap::new().set("href", x.k("url").t()), Some(st! {"color" => c::PURPLE, "fontWeight" => 700, "textDecoration" => "underline"}), vec![t(x.k("linkLabel").t()), t(" →")]),
                        ],
                    )],
                ),
            ],
        ));
    }
    section(OMap::new(), Some(st! {"backgroundColor" => c::PURPLE_BG, "borderLeft" => format!("3px solid {}", c::PURPLE), "padding" => "22px 24px 8px"}), kids)
}

fn money(r: J) -> Vec<Node> {
    let mut out: Vec<Node> = r
        .k("money")
        .arr()
        .iter()
        .map(|m| {
            let m = j(m);
            row(
                OMap::new(),
                None,
                vec![
                    column(OMap::new(), Some(st! {"padding" => "0 0 9px"}), vec![text(ts(st! {"fontSize" => "16px", "color" => c::BODY}), vec![t(m.k("label").t())])]),
                    column(OMap::new(), Some(st! {"padding" => "0 0 9px", "textAlign" => "right"}), vec![text(ts(st! {"fontSize" => "16px", "color" => c::BODY}), vec![t(m.k("amount").t())])]),
                ],
            )
        })
        .collect();
    out.push(row(
        OMap::new(),
        Some(st! {"borderTop" => format!("1px solid {}", c::INK)}),
        vec![
            column(OMap::new(), Some(st! {"paddingTop" => "14px"}), vec![text(ts(st! {"fontSize" => "24px", "color" => c::INK}), vec![t(NET_SALES)])]),
            column(OMap::new(), Some(st! {"paddingTop" => "14px", "textAlign" => "right"}), vec![text(ts(st! {"fontSize" => "24px", "fontWeight" => 700, "color" => c::INK}), vec![t(r.k("netLabel").t())])]),
        ],
    ));
    out
}

fn band(store: &str, brand: J) -> Node {
    let dark = brand.k("logoDarkUrl");
    let logo = if dark.some() { dark } else { brand.k("logoUrl") };
    let width = brand.k("logoWidth").n().map(|w| w).unwrap_or(160.0).max(100.0).min(220.0);
    let inner = match logo.st() {
        Some(l) => img(OMap::new(), store.into(), l.into(), SV::N(width), SV::U, Some(st! {"margin" => "0 auto", "height" => "auto"})),
        None => text(ts(st! {"fontSize" => "26px", "letterSpacing" => "6px", "textTransform" => "uppercase", "color" => "#ffffff"}), vec![t(store)]),
    };
    section(OMap::new(), Some(st! {"padding" => "44px 24px 40px", "textAlign" => "center"}), vec![inner])
}

fn footer(store: &str, r: J) -> Node {
    let dot = || el("span").s(st! {"color" => c::MUTED}).text(" · ").n();
    section(
        cls("r-pad"),
        Some(st! {"backgroundColor" => c::FOOTER, "padding" => "28px 40px 30px", "textAlign" => "center"}),
        vec![
            text(
                ts(st! {"fontSize" => "13px", "fontWeight" => 700, "color" => c::INK, "paddingBottom" => "10px"}),
                vec![
                    t(store),
                    dot(),
                    link(OMap::new().set("href", r.k("analyticsUrl").t()), Some(st! {"color" => c::INK}), vec![t(ANALYTICS)]),
                    dot(),
                    link(OMap::new().set("href", r.k("settingsUrl").t()), Some(st! {"color" => c::INK}), vec![t(SETTINGS)]),
                ],
            ),
            text(ts(st! {"fontSize" => "13px", "lineHeight" => "19px", "color" => c::BODY}), vec![t(r.k("footer").t()), el("br").n(), t(FIGURES_NOTE)]),
        ],
    )
}

fn html(store: &str, brand: J, preview: &str, r: J) -> String {
    let band_colour = if brand.k("logoDarkUrl").truthy() || !brand.k("logoUrl").truthy() { c::BAND } else { c::LIGHT_BAND };
    let bar_list = r.k("bars").arr();
    let best = bar_list.iter().any(|b| j(b).k("best").truthy());
    let todo_box = || if r.k("todos").len() > 0 { Some(todos(r)) } else { None };
    let todos_first = r.k("todosFirst").truthy();

    let top = section(
        OMap::new(),
        Some(st! {"backgroundColor" => band_colour}),
        vec![
            band(store, brand),
            section(
                cls("r-band"),
                Some(st! {"padding" => "0 32px"}),
                vec![section(
                    cls("r-pad"),
                    Some(st! {"backgroundColor" => "#ffffff", "padding" => "44px 40px 8px", "textAlign" => "center"}),
                    vec![
                        text(ts(st! {"fontSize" => "12px", "letterSpacing" => "2.6px", "textTransform" => "uppercase", "color" => c::PURPLE, "paddingBottom" => "14px"}), vec![t(r.k("kicker").t())]),
                        super::html::text_p(cls("r-title"), Some(ts(st! {"fontSize" => "42px", "lineHeight" => "46px", "color" => c::INK})), vec![t(r.k("title").t())]),
                        text(ts(st! {"fontSize" => "17px", "fontStyle" => "italic", "color" => c::BODY, "paddingTop" => "8px"}), vec![t(r.k("periodLabel").t())]),
                    ],
                )],
            ),
        ],
    );

    let mut card = vec![block(
        28,
        vec![section(
            OMap::new(),
            Some(st! {"backgroundColor" => c::PURPLE_BG, "borderRadius" => "6px", "padding" => "28px 22px 24px", "textAlign" => "center"}),
            vec![
                text(ts(st! {"fontSize" => "15px", "fontStyle" => "italic", "color" => c::PURPLE}), vec![t(NET_SALES)]),
                super::html::text_p(cls("r-net"), Some(ts(st! {"fontSize" => "60px", "lineHeight" => "66px", "color" => c::INK})), vec![t(r.k("netLabel").t())]),
                text(ts(st! {"fontSize" => "13px", "color" => c::BODY, "padding" => "8px 0 22px"}), vec![if r.k("change").truthy() { change_pill(r.k("change")) } else { Node::None }, t(r.k("changeNote").t())]),
                if !bar_list.is_empty() && best { bars(bar_list) } else { Node::None },
                if r.k("barNote").truthy() { text(ts(st! {"fontSize" => "13px", "fontStyle" => "italic", "color" => c::BODY, "paddingTop" => "12px"}), vec![t(r.k("barNote").t())]) } else { Node::None },
            ],
        )],
    )];
    card.push(block(22, stats(r)));
    if r.k("history").len() > 1 {
        card.push(block(36, vec![divider(&r.k("historyTitle").t()), history(r.k("history").arr())]));
    }
    card.push(section(
        OMap::new(),
        Some(st! {"padding" => "30px 24px 0", "textAlign" => "center"}),
        vec![link(
            OMap::new().set("href", r.k("button").k("url").t()),
            Some(st! {"display" => "inline-block", "backgroundColor" => c::BAND, "color" => "#ffffff", "fontFamily" => FONT, "fontSize" => "16px", "padding" => "14px 30px", "borderRadius" => "4px", "textDecoration" => "none"}),
            vec![t(r.k("button").k("label").t()), t(" →")],
        )],
    ));
    if todos_first {
        if let Some(b) = todo_box() {
            card.push(block(40, vec![b]));
        }
    }
    if r.k("sellers").len() > 0 {
        let mut k = vec![divider(&r.k("sellersTitle").t())];
        k.extend(sellers(r.k("sellers").arr()));
        card.push(block(40, k));
    }
    if r.k("sources").len() > 0 {
        let mut k = vec![divider(SOURCES)];
        k.extend(sources(r.k("sources").arr()));
        card.push(block(36, k));
    }
    if !todos_first {
        if let Some(b) = todo_box() {
            card.push(block(24, vec![b]));
        }
    }
    let mut m = vec![divider(&r.k("moneyTitle").t())];
    m.extend(money(r));
    card.push(block(36, m));
    card.push(section(OMap::new(), Some(st! {"padding" => "44px 0 0"}), vec![footer(store, r)]));

    let below = section(
        cls("r-band"),
        Some(st! {"padding" => "0 32px 40px"}),
        vec![section(OMap::new(), Some(st! {"backgroundColor" => "#ffffff", "boxShadow" => "0 12px 40px rgba(20, 20, 20, 0.08)"}), card)],
    );
    let body_style = st! {"margin" => 0, "padding" => 0, "backgroundColor" => "#ffffff", "fontFamily" => FONT, "color" => c::INK};
    document(
        vec![el("style").text(RESPONSIVE).n()],
        vec![super::html::preview(preview)],
        body_style,
        vec![container(st! {"maxWidth" => "640px", "width" => "100%", "margin" => "0 auto"}, vec![top, below])],
    )
}

/// The report branch of `renderEmail`.
pub fn render(id: &str, dv: &Value) -> Option<EmailBody> {
    let d = j(dv);
    let custom = trim(&d.k("custom").k("subject").t_or("")).to_string();
    let subject = if custom.is_empty() { copy(id, d)?.subject } else { custom };
    let text_part = squash(&report_plain_text(d).split('\n').map(str::to_string).collect::<Vec<_>>());
    let store = d.k("storeName").t();
    let html = html(&store, d.k("brand"), &subject, d.k("report"));
    Some(EmailBody { subject, text: text_part, html })
}

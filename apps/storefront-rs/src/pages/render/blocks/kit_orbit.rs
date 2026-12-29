//! The kit's Orbit (`sections/blocks-kit-orbit.tsx` over `kit-orbit.tsx`, `kit-orbit-item.tsx`)
//! and Unboxing (`sections/blocks-kit-unbox.tsx` over `kit-unbox.tsx`, `kit-unbox-box.tsx`).
//! An Orbit place's product is found before the page draws (`home_data.rs`, `orbitProduct`) and
//! put in its props (`resolved`). The Orbit turns by CSS alone; the Unboxing's film is played by
//! `unbox_script.js` (`unbox-play.ts`, in `home_script.rs`).
use super::home::{picture, Pic, PicOpts};
use super::html::{attr, esc, num, s, truthy};
use super::{slot, Cx, Props, Writer};
use crate::pages::render::main_product::html::js_trim;
use serde_json::{json, Value as Json};

pub fn writer(kind: &str) -> Option<Writer> {
    let defaults: fn() -> Json = match kind {
        "KitOrbit" => || {
            let item = json!({ "type": "KitOrbitItem", "props": { "collection": "all", "productHandle": "", "picks": "daily" } });
            json!({ "content": [item.clone(), item.clone(), item.clone(), item.clone(), item.clone(), item], "seconds": 60 })
        },
        "KitOrbitItem" => || json!({ "collection": "all", "productHandle": "", "picks": "daily" }),
        "KitUnbox" => || json!({ "content": [], "length": 2.2 }),
        "KitUnboxBox" => || json!({ "content": [], "mark": { "url": "", "alt": "" }, "ribbon": true, "tag": "" }),
        "KitProduct" => || json!({ "productHandle": "", "content": [] }),
        "KitProductPicture" => || json!({ "ratio": "square", "ground": true, "second": true }),
        "KitProductLink" => || json!({ "label": "Shop now", "variant": "dark", "size": "default", "caps": false, "phoneFull": false }),
        _ => return None,
    };
    Some(Writer { defaults, own: true, render })
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "KitOrbit" => orbit(p, cx, out),
        "KitOrbitItem" => orbit_item(p, cx, out),
        "KitUnbox" => unbox(p, cx, out),
        "KitUnboxBox" => unbox_box(p, cx, out),
        // A chosen product that was found sells itself with the product page's blocks in its own
        // scope (`KitProductScope`), not ported: the page hands back. One not found draws nothing.
        "KitProduct" => {
            if p.get("resolved").is_some_and(|r| !r.is_null()) {
                cx.skip("KitProduct:product");
            }
        }
        // Outside a Product (and off a product page) there is no product: nothing.
        "KitProductPicture" | "KitProductLink" => {
            if cx.page.product.is_some() {
                cx.skip(kind);
            }
        }
        _ => cx.skip(kind),
    }
}

/// `Number(v) || fallback`, kept in the range.
fn number_or(v: Option<&Json>, fallback: f64, min: f64, max: f64) -> f64 {
    let n = match v {
        Some(Json::Number(x)) => x.as_f64().unwrap_or(f64::NAN),
        Some(Json::String(t)) if js_trim(t).is_empty() => 0.0,
        Some(Json::String(t)) => js_trim(t).parse().unwrap_or(f64::NAN),
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Null) => 0.0,
        _ => f64::NAN,
    };
    let n = if n.is_nan() || n == 0.0 { fallback } else { n };
    n.min(max).max(min)
}

// ---- Orbit ----

const STAGE: &str = "relative mx-auto! flex w-full max-w-[26.25rem] flex-col items-center gap-8 text-center md:aspect-square md:max-w-[53.75rem] md:justify-center md:gap-0 md:[container-type:inline-size] md:[&:has([data-orbit]:is(:hover,:focus-visible))_[data-orbit]]:[animation-play-state:paused] max-md:[&>:not([data-orbit])]:mt-4!";
const PHONE_GRID: &str = "max-md:grid! max-md:max-w-none! max-md:grid-cols-3 max-md:gap-x-2! max-md:gap-y-3! max-md:[&>:not([data-orbit])]:col-span-3 max-md:[&_[data-orbit]>span]:size-full max-md:[&_[data-orbit]>span]:aspect-square";
const ITEM: &str = "block text-inherit no-underline [--orbit-a:calc(360deg/var(--orbit-n)*var(--orbit-i)-90deg)] [--orbit-r:40cqw] md:absolute md:top-1/2 md:left-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:transform-[rotate(var(--orbit-a))_translateX(var(--orbit-r))_rotate(calc(var(--orbit-a)*-1))] motion-safe:md:animate-[kit-orbit_var(--orbit-time)_linear_infinite] focus-visible:outline-none";
const DISC: &str = "relative block size-[clamp(11.25rem,68vw,17.5rem)] overflow-hidden rounded-full motion-safe:md:animate-[kit-float_8s_ease-in-out_infinite] motion-safe:md:[animation-delay:calc(var(--orbit-i)*-1.3s)] bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] transition-[scale] duration-250 hover:scale-[1.04] [a:focus-visible>&]:outline-2 [a:focus-visible>&]:outline-(--primary) md:size-[clamp(6.5rem,10vw,10.5rem)] [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover";

/// `ORBIT_PLACES`.
fn places() -> String {
    let mut parts: Vec<String> = (1..=10).map(|i| format!("[&>:nth-child({i}_of_[data-orbit])]:[--orbit-i:{}]", i - 1)).collect();
    for i in 1..=10 {
        if i < 10 {
            parts.push(format!("[&:has(>:nth-child({i}_of_[data-orbit])):not(:has(>:nth-child({}_of_[data-orbit])))]:[--orbit-n:{i}]", i + 1));
        } else {
            parts.push("[&:has(>:nth-child(10_of_[data-orbit]))]:[--orbit-n:10]".to_string());
        }
    }
    parts.join(" ")
}

fn orbit(p: &Props, cx: Cx<'_>, out: &mut String) {
    let time = number_or(p.get("seconds"), 60.0, 10.0, 600.0);
    out.push_str(&format!("<div{} data-slot=\"orbit\" style=\"--orbit-time:{}s\">", attr("data-block-id", s(p, "id")), num(time)));
    let class = format!("{STAGE} {}{}", places(), if truthy(p, "phoneGrid") { format!(" {PHONE_GRID}") } else { String::new() });
    slot(p.get("content"), "div", Some(&class), None, cx, out);
    out.push_str("</div>");
}

fn orbit_item(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(resolved) = p.get("resolved").filter(|r| r.is_object()) else { return };
    let Some(image) = resolved.pointer("/images/0").filter(|i| i.is_object()) else { return };
    let handle = resolved.get("handle").and_then(Json::as_str).unwrap_or("");
    let title = resolved.get("title").and_then(Json::as_str).unwrap_or("");
    let alt = image.get("alt").and_then(Json::as_str).filter(|a| !a.is_empty()).unwrap_or(title);
    let pic = Pic::of(Some(image), image.get("url").and_then(Json::as_str).unwrap_or(""));
    let Some(img) = picture(&pic, &PicOpts { alt, fill: true, sizes: Some("(min-width: 990px) 18vw, 68vw"), ..Default::default() }) else {
        cx.skip("KitOrbitItem:blur");
        return;
    };
    out.push_str(&format!(
        "<a{} data-orbit=\"\" href=\"/products/{}\" class=\"{}\"><span class=\"{}\">{img}</span></a>",
        attr("data-block-id", s(p, "id")),
        esc(handle),
        esc(ITEM),
        esc(DISC)
    ));
}

// ---- Unboxing ----

const HOST: &str = "group/unbox relative w-full data-play:h-[calc(100svh*(1+var(--pin)))]";
const UNBOX_STAGE: &str = "group-data-play/unbox:sticky group-data-play/unbox:top-0 group-data-play/unbox:flex group-data-play/unbox:h-svh group-data-play/unbox:items-center group-data-play/unbox:overflow-y-clip";
const CONTENT: &str = "flex w-full flex-col gap-8 py-16 group-data-play/unbox:h-full group-data-play/unbox:items-center group-data-play/unbox:justify-center group-data-play/unbox:gap-6 group-data-play/unbox:py-8 group-data-play/unbox:text-center";
const GROW: &str = "group-data-play/unbox:[&>:has([data-unbox=scene])]:min-h-0 group-data-play/unbox:[&>:has([data-unbox=scene])]:w-full group-data-play/unbox:[&>:has([data-unbox=scene])]:max-h-[calc(20rem+var(--box-h))] group-data-play/unbox:[&>:has([data-unbox=scene])]:flex-1";
const SCENE: &str = "relative w-full group-data-play/unbox:h-full group-data-play/unbox:max-h-[calc(20rem+var(--box-h))] group-data-play/unbox:min-h-0 group-data-play/unbox:flex-1 group-data-play/unbox:[perspective:93.75rem] [--box-0:color-mix(in_srgb,var(--border)_26%,var(--background))] [--box-1:color-mix(in_srgb,var(--border)_62%,var(--background))] [--box-2:var(--border)] [--box-3:color-mix(in_srgb,var(--border)_86%,var(--foreground))] [--box-4:color-mix(in_srgb,var(--border)_68%,var(--foreground))] [--box-deep:color-mix(in_srgb,var(--primary)_58%,#140d1c)] [--box-in:color-mix(in_srgb,var(--primary)_88%,#140d1c)] [--box-lit:color-mix(in_srgb,var(--primary)_72%,#ffffff)]";
const GREY: &str = "[&]:[--box-0:#ececf1] [&]:[--box-1:#e0e0e7] [&]:[--box-2:#d6d6df] [&]:[--box-3:#c6c6d1] [&]:[--box-4:#b8b8c5] [[data-theme=dark]_&]:[--box-0:#dcdce3] [[data-theme=dark]_&]:[--box-1:#cfcfd8] [[data-theme=dark]_&]:[--box-2:#c2c2cd] [[data-theme=dark]_&]:[--box-3:#aeaebb] [[data-theme=dark]_&]:[--box-4:#9e9eac]";
const ROW: [&str; 4] = [
    "group-data-play/unbox:absolute group-data-play/unbox:inset-x-0 group-data-play/unbox:top-[6%] group-data-play/unbox:z-[2]",
    "group-data-play/unbox:[&_[data-slot=product-row]]:snap-none group-data-play/unbox:[&_[data-slot=product-row]]:justify-center group-data-play/unbox:[&_[data-slot=product-row]]:gap-[clamp(0.75rem,2vw,1.5rem)] group-data-play/unbox:[&_[data-slot=product-row]]:overflow-visible group-data-play/unbox:[&_[data-slot=product-row]]:pb-0!",
    "group-data-play/unbox:[&_[data-slot=product-row]>*]:relative group-data-play/unbox:[&_[data-slot=product-row]>*]:max-w-[12.5rem] group-data-play/unbox:[&_[data-slot=product-row]>*]:min-w-0 group-data-play/unbox:[&_[data-slot=product-row]>*]:flex-[1_1_0] group-data-play/unbox:[&_[data-slot=product-row]>*]:text-left",
    "group-data-play/unbox:[&_[data-card-media]]:shadow-[0_0.5rem_1.25rem_-0.875rem_rgba(31,31,33,0.4)]",
];

const PIECE: &str = "absolute block";
const BOX: &str = "pointer-events-none absolute bottom-0 left-1/2 hidden h-(--box-h) w-[clamp(16.25rem,24vw,21.25rem)] [transform-style:preserve-3d] group-data-play/unbox:block";
const GROUND: &str = "inset-x-[-10%] bottom-[-1rem] h-[2.875rem] bg-[radial-gradient(52%_50%_at_50%_50%,rgba(31,31,33,0.34),rgba(31,31,33,0.14)_55%,rgba(31,31,33,0)_76%)]";
const SHELL: &str = "inset-0 rounded-(--radius) bg-[linear-gradient(90deg,rgba(255,255,255,0.75),rgba(255,255,255,0)_22%),linear-gradient(90deg,rgba(31,31,33,0)_68%,rgba(31,31,33,0.09)),linear-gradient(158deg,var(--box-0)_0%,var(--box-1)_46%,var(--box-3)_100%)] shadow-[inset_0_0_0_0.0625rem_var(--box-3),inset_0_0.0625rem_0_rgba(255,255,255,0.9),0_1.375rem_2.5rem_-1.625rem_rgba(31,31,33,0.35)]";
const INSIDE: &str = "inset-x-[0.6875rem] top-[0.5625rem] bottom-0 rounded-t-[0.1875rem] bg-[radial-gradient(120%_78%_at_50%_116%,var(--box-lit)_0%,rgba(255,255,255,0)_58%),linear-gradient(180deg,var(--box-deep)_0%,var(--box-in)_60%,var(--box-lit)_100%)] shadow-[inset_0_1rem_1.25rem_-0.625rem_rgba(0,0,0,0.62),inset_0.8125rem_0_1.125rem_-0.875rem_rgba(0,0,0,0.7),inset_-0.8125rem_0_1.125rem_-0.875rem_rgba(0,0,0,0.55)]";
const LID: &str = "inset-x-0 top-0 h-[36%] origin-top [transform-style:preserve-3d]";
const LID_FACE: &str = "inset-0 rounded-t-(--radius) border-[0.0625rem] border-(--box-3) border-b-transparent bg-[linear-gradient(90deg,rgba(255,255,255,0.8),rgba(255,255,255,0)_20%),linear-gradient(90deg,rgba(31,31,33,0)_66%,rgba(31,31,33,0.08)),linear-gradient(152deg,var(--box-0)_0%,var(--box-1)_58%,var(--box-3)_100%)] shadow-[inset_0_0.0625rem_0_rgba(255,255,255,0.95),0_0.125rem_0.1875rem_-0.0625rem_rgba(31,31,33,0.18)] [backface-visibility:hidden]";
const LID_LINING: &str = "inset-0 rounded-t-(--radius) border-[0.0625rem] border-(--box-deep) border-b-transparent bg-[radial-gradient(90%_70%_at_50%_100%,var(--box-lit)_0%,rgba(255,255,255,0)_62%),linear-gradient(180deg,var(--box-deep)_0%,var(--box-in)_78%)] shadow-[inset_0_0.625rem_0.875rem_-0.5rem_rgba(0,0,0,0.55)] [backface-visibility:hidden] [transform:rotateX(180deg)]";
const SHADOW: &str = "inset-x-[0.125rem] bottom-[64%] h-[2.125rem] bg-[linear-gradient(to_top,rgba(31,31,33,0.34),rgba(31,31,33,0.12)_45%,rgba(31,31,33,0)_100%)]";
const SPILL: &str = "inset-x-[-6%] bottom-[62%] h-24 bg-[radial-gradient(64%_100%_at_50%_100%,color-mix(in_srgb,var(--primary)_34%,transparent)_0%,color-mix(in_srgb,var(--primary)_14%,transparent)_40%,rgba(255,255,255,0)_74%)]";
const WALL: &str = "inset-x-0 bottom-0 h-[64%] rounded-b-(--radius) bg-[linear-gradient(90deg,rgba(255,255,255,0.7),rgba(255,255,255,0)_18%),linear-gradient(90deg,rgba(31,31,33,0)_62%,rgba(31,31,33,0.1)),linear-gradient(160deg,var(--box-1)_0%,var(--box-2)_52%,var(--box-4)_100%)] shadow-[inset_0_0_0_0.0625rem_var(--box-3)]";
const LIP: &str = "inset-x-[-0.0625rem] top-0 h-[0.4375rem] rounded-t-[0.125rem] bg-[linear-gradient(180deg,var(--box-0)_0%,var(--box-2)_55%,var(--box-4)_100%)] shadow-[inset_0_0.0625rem_0_rgba(255,255,255,0.95),0_0.125rem_0.25rem_-0.0625rem_rgba(31,31,33,0.4)]";
const MARK: &str = "bottom-[16%] left-1/2 w-[clamp(11.875rem,64%,25rem)] -translate-x-1/2 [&_img]:h-auto! [&_img]:w-full! [&_img]:opacity-[0.92] [&_img]:mix-blend-multiply [&_img]:[filter:saturate(1.05)_drop-shadow(0_0.0625rem_0_rgba(255,255,255,0.6))]";
const TAG: &str = "absolute bottom-[calc(var(--box-h)*0.5)] left-1/2 z-[5] m-0! hidden -translate-x-1/2 -rotate-4 rounded-full bg-(--primary) px-4! py-2! font-(family-name:--font-heading) text-xs! font-bold tracking-[0.08em] whitespace-nowrap text-(--background) uppercase shadow-[0_0.375rem_1.125rem_color-mix(in_srgb,var(--primary)_32%,transparent)] group-data-play/unbox:block";
const SATIN: &str = "bg-[linear-gradient(100deg,color-mix(in_srgb,var(--primary)_78%,#000)_0%,var(--primary)_42%,color-mix(in_srgb,var(--primary)_62%,#fff)_58%,var(--primary)_78%)]";
const RIBBON: [(&str, &str); 8] = [
    ("ribbon down", "inset-y-0 left-1/2 ml-[-6.5%]! w-[13%]"),
    ("ribbon left", "top-[30%] left-0 h-[11%] w-1/2"),
    ("ribbon right", "top-[30%] right-0 h-[11%] w-1/2"),
    ("ribbon tailLeft", "top-[33%] left-[40%] h-1/5 w-[9%] origin-top rounded-b-[40%]"),
    ("ribbon tailRight", "top-[33%] right-[40%] h-1/5 w-[9%] origin-top rounded-b-[40%]"),
    ("ribbon loopLeft", "top-1/5 left-[22%] h-[22%] w-[24%] origin-right rounded-[50%_50%_45%_45%]"),
    ("ribbon loopRight", "top-1/5 right-[22%] h-[22%] w-[24%] origin-left rounded-[50%_50%_45%_45%]"),
    ("knot", "top-[28%] left-1/2 ml-[-6.5%]! h-[10%] w-[13%] rounded-[calc(var(--radius)/2)] shadow-[0_0.0625rem_0.1875rem_rgba(0,0,0,0.25)]"),
];

fn piece(rest: &str) -> String {
    esc(&format!("{PIECE} {rest}"))
}

fn unbox(p: &Props, cx: Cx<'_>, out: &mut String) {
    let pin = number_or(p.get("length"), 2.2, 1.0, 5.0);
    out.push_str(&format!(
        "<div{} data-slot=\"unbox\" data-heading-no-mask=\"\" class=\"{}\" style=\"--pin:{};--box-h:clamp(12.5rem,27svh,18.125rem)\"><div data-unbox=\"stage\" class=\"{}\">",
        attr("data-block-id", s(p, "id")),
        esc(HOST),
        num(pin),
        esc(UNBOX_STAGE)
    ));
    slot(p.get("content"), "div", Some(&format!("{CONTENT} {GROW}")), None, cx, out);
    out.push_str("</div><span hidden=\"\"></span></div>");
}

fn unbox_box(p: &Props, cx: Cx<'_>, out: &mut String) {
    let label = js_trim(s(p, "tag").unwrap_or("")).to_string();
    let class = if truthy(p, "grey") { format!("{SCENE} {GREY}") } else { SCENE.to_string() };
    out.push_str(&format!(
        "<div{} data-slot=\"unbox-box\" data-unbox=\"scene\" class=\"{}\"><div aria-hidden=\"true\" data-unbox=\"box\" class=\"{}\"><span class=\"{}\"></span><span class=\"{}\"></span><span class=\"{}\"></span><span data-unbox=\"lid\" class=\"{}\"><span class=\"{}\"></span><span class=\"{}\"></span></span></div>",
        attr("data-block-id", s(p, "id")),
        esc(&class),
        esc(&format!("{BOX} z-[1]")),
        piece(GROUND),
        piece(SHELL),
        piece(INSIDE),
        piece(LID),
        piece(LID_FACE),
        piece(LID_LINING)
    ));
    slot(p.get("content"), "div", Some(&ROW.join(" ")), None, cx, out);
    if !label.is_empty() {
        out.push_str(&format!("<p data-unbox=\"tag\" class=\"{}\">{}</p>", esc(TAG), esc(&label)));
    }
    out.push_str(&format!(
        "<div aria-hidden=\"true\" data-unbox=\"box\" class=\"{}\"><span data-unbox=\"glow\" class=\"{}\"></span><span data-unbox=\"glow\" class=\"{}\"></span><span class=\"{}\"><span class=\"{}\"></span>",
        esc(&format!("{BOX} z-[3]")),
        piece(SHADOW),
        piece(SPILL),
        piece(WALL),
        piece(LIP)
    ));
    let mark = p.get("mark").and_then(|m| m.get("url")).and_then(Json::as_str).filter(|u| !u.is_empty());
    if let Some(url) = mark {
        let img = picture(&Pic { url, variants: None, thumbhash: None, width: None }, &PicOpts { alt: "", aria_hidden: true, ..Default::default() }).unwrap_or_default();
        out.push_str(&format!("<span class=\"{}\">{img}</span>", piece(MARK)));
    }
    out.push_str("</span>");
    if truthy(p, "ribbon") {
        for (moves, class) in RIBBON {
            out.push_str(&format!("<span data-unbox=\"{moves}\" class=\"{}\"></span>", esc(&format!("{PIECE} {SATIN} {class}"))));
        }
    }
    out.push_str("</div></div>");
}

//! Shopify's font filters, as `packages/core/src/theme-import/filters.ts:270`-`303`:
//! `font_face` and `font_url` print nothing and record the font (the layout loads every font a
//! render asked for, see `Rendered::fonts`); `font_modify` swaps weight or style in the handle.

use crate::liquid::context::Context;
use crate::liquid::drops::font::{as_font, split_handle, FontDrop};
use crate::liquid::engine::Engine;
use crate::liquid::error::{Error, Result};
use crate::liquid::filters::koomerce::ks;
use crate::liquid::filters::math::js_round;
use crate::liquid::value::{num_to_string, str_to_number, Value};

/// Notes a non-system theme font for the layout. Like TS `runtimeOf(this).fonts.set(..)`, a
/// render without a runtime fails here (and only here: a system font or a non-font is ignored
/// before the runtime is asked for).
fn record(ctx: &mut Context, font: &Value) -> Result<()> {
    if let Some(f) = as_font(font) {
        if !f.system {
            if ctx.runtime.is_none() {
                return Err(Error::render("Liquid render without a runtime"));
            }
            if !ctx.fonts.iter().any(|h| *h == f.handle) {
                ctx.fonts.push(f.handle.clone());
            }
        }
    }
    Ok(())
}

/// `/^[+-]\d+$/`.
fn is_signed_int(v: &str) -> bool {
    let b = v.as_bytes();
    b.len() >= 2 && matches!(b[0], b'+' | b'-') && b[1..].iter().all(u8::is_ascii_digit)
}

fn font_modify(font: Value, attr: &str, value: &str) -> Value {
    let Some(f) = as_font(&font) else { return font };
    let Some((base, style, weight)) = split_handle(&f.handle) else { return font };
    match attr {
        "weight" => {
            let w = weight as f64;
            let next = match value {
                "bold" | "bolder" => (w + 3.0).max(7.0).min(9.0),
                "lighter" => (w - 3.0).max(1.0),
                "normal" => 4.0,
                v if is_signed_int(v) => w + str_to_number(v) / 100.0,
                v => str_to_number(v) / 100.0,
            };
            let r = js_round(next);
            let clamped = if r.is_nan() { r } else { r.min(9.0).max(1.0) };
            FontDrop::new(&format!("{base}_{style}{}", num_to_string(clamped))).value()
        }
        "style" => {
            let s = match value {
                "italic" => 'i',
                "oblique" => 'o',
                _ => 'n',
            };
            FontDrop::new(&format!("{base}_{s}{weight}")).value()
        }
        _ => font,
    }
}

pub fn register(e: &mut Engine) {
    e.register_filter("font_face", |ctx, v, _| {
        record(ctx, &v)?;
        Ok(Value::from(""))
    });
    e.register_filter("font_url", |ctx, v, _| {
        record(ctx, &v)?;
        Ok(Value::from(""))
    });
    e.register_filter("font_modify", |_, v, a| Ok(font_modify(v, &ks(&a.js(0)), &ks(&a.js(1)))));
}

#[cfg(test)]
mod tests {
    use crate::liquid::drops::color::ColorDrop;
    use crate::liquid::drops::font::FontDrop;
    use crate::liquid::engine::Engine;
    use crate::liquid::runtime::ThemeRuntime;
    use crate::liquid::value::{Obj, Value};
    use std::sync::Arc;

    /// Expected lines are the TS engine's output for the same template (bun, 24 Dec 2026).
    #[test]
    fn font_and_color_drops_like_ts() {
        let t = "{{ f.family }}|{{ f.fallback_families }}|{{ f.weight }}|{{ f.style }}|{{ f.system? }}|{{ f }}|{{ f | font_modify: 'weight', 'bold' }}|{{ f | font_modify: 'weight', 'lighter' }}|{{ f | font_modify: 'weight', '+200' }}|{{ f | font_modify: 'weight', '-100' }}|{{ f | font_modify: 'weight', '900' }}|{{ f | font_modify: 'weight', 'normal' }}|{{ f | font_modify: 'weight', 'x' }}|{{ f | font_modify: 'style', 'italic' }}|{{ f | font_modify: 'style', 'oblique' }}|{{ f | font_modify: 'style', 'normal' }}|{{ f | font_modify: 'nope', 'x' }}|{{ f | font_modify: 'weight', 'bold' | font_modify: 'style', 'italic' }}|{% assign b = f | font_modify: 'weight', 'bolder' %}{{ b.weight }} {{ b.family }}|{{ f | font_face }}{{ f | font_url }}|{{ c }}|{{ c.red }} {{ c.alpha }} {{ c.rgb }} {{ c.rgba }} {{ c.hex }}|{{ c | color_to_rgb }}|{{ c | color_lighten: 10 }}|{{ f | json }}|{{ c | json }}";
        let c = "|#112233|17 0.5019607843137255 17 34 51 17 34 51 / 0.5019607843137255 #112233|rgba(17, 34, 51, 0.5019607843137255)|#1e3c59";
        let sys = "-apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif";
        let cases = [
            ("inter_n4", format!("Inter|sans-serif|400|normal|false|inter_n4|inter_n7|inter_n1|inter_n6|inter_n3|inter_n9|inter_n4|inter_nNaN|inter_i4|inter_o4|inter_n4|inter_n4|inter_i7|700 Inter|{c}|\"inter_n4\"|\"#112233\""), true),
            ("playfair_display_i7", format!("Playfair Display|sans-serif|700|italic|false|playfair_display_i7|playfair_display_i9|playfair_display_i4|playfair_display_i9|playfair_display_i6|playfair_display_i9|playfair_display_i4|playfair_display_iNaN|playfair_display_i7|playfair_display_o7|playfair_display_n7|playfair_display_i7|playfair_display_i9|900 Playfair Display|{c}|\"playfair_display_i7\"|\"#112233\""), true),
            ("system_n4", format!("{sys}|sans-serif|400|normal|true|system_n4|system_n7|system_n1|system_n6|system_n3|system_n9|system_n4|system_nNaN|system_i4|system_o4|system_n4|system_n4|system_i7|700 {sys}|{c}|\"system_n4\"|\"#112233\""), false),
            ("noto_serif_o3", format!("Noto Serif|serif|300|oblique|false|noto_serif_o3|noto_serif_o7|noto_serif_o1|noto_serif_o5|noto_serif_o2|noto_serif_o9|noto_serif_o4|noto_serif_oNaN|noto_serif_i3|noto_serif_o3|noto_serif_n3|noto_serif_o3|noto_serif_i7|700 Noto Serif|{c}|\"noto_serif_o3\"|\"#112233\""), true),
            ("sans-serif", format!("{sys}|sans-serif|400|normal|true{}|400 {sys}|{c}|\"sans-serif\"|\"#112233\"", "|sans-serif".repeat(13)), false),
            ("weird", format!("Weird|sans-serif|400|normal|false{}|400 Weird|{c}|\"weird\"|\"#112233\"", "|weird".repeat(13)), true),
        ];
        let e = Engine::theme(None);
        let tpl = e.parse(t).unwrap();
        for (handle, want, recorded) in cases {
            let mut env = Obj::new();
            env.insert("f", FontDrop::new(handle).value());
            env.insert("c", ColorDrop::new("#11223380").value());
            let rt: Arc<dyn std::any::Any + Send + Sync> = Arc::new(ThemeRuntime::default());
            let r = e.render_with(&tpl, env.clone(), Value::from(Obj::new()), Some(rt)).unwrap();
            assert_eq!(r.html, want, "{handle}");
            // Without a runtime a theme font fails the render, as TS `runtimeOf` throws.
            assert_eq!(e.render(&tpl, env, Value::from(Obj::new())).is_err(), recorded, "{handle} without runtime");
            assert_eq!(r.fonts, if recorded { vec![handle.to_string()] } else { Vec::<String>::new() }, "{handle}");
        }
    }

    #[test]
    fn date_reports_clock_reads() {
        let e = Engine::theme(None);
        let run = |s: &str| e.parse_and_render(s, Obj::new(), Value::from(Obj::new())).unwrap().clock_read;
        assert!(run("{{ 'now' | date: '%Y' }}"));
        assert!(run("{{ 'today' | date: 'date' }}"));
        assert!(!run("{{ '2024-01-01' | date: '%Y' }}"));
    }
}

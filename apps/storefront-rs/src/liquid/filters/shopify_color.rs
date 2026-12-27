//! Shopify's colour filters (`color_to_rgb`, `color_mix`, `color_contrast`, ...), exactly as
//! `packages/core/src/theme-import/filters.ts:305`-`373` with the maths of `filter-values.ts:256`
//! (`toRgb`, `rgbToHsl`, `hslToHex`, `brightness`). Every input goes through `ColorDrop`: a
//! colour that is not `#rgb`/`#rrggbb` (with optional alpha) counts as black.

use crate::liquid::drops::color::{as_color, ColorDrop};
use crate::liquid::engine::Engine;
use crate::liquid::filters::koomerce::ks;
use crate::liquid::filters::math::js_round;
use crate::liquid::value::{js_number, num_to_string, Value};

#[derive(Clone, Copy, Debug)]
pub struct Rgba {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub a: f64,
}

/// `toRgb`: a colour object stays, anything else is read as text.
pub fn to_rgb(v: &Value) -> Rgba {
    let own;
    let c = match as_color(v) {
        Some(c) => c,
        None => {
            own = ColorDrop::new(&ks(v));
            &own
        }
    };
    Rgba { r: c.red as f64, g: c.green as f64, b: c.blue as f64, a: c.alpha }
}

/// `Math.max` / `Math.min` of two: NaN wins.
fn jmax(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}
fn jmin(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

/// `rgbToHsl`: hue in degrees, saturation and lightness in percent, unrounded.
pub fn rgb_to_hsl(c: Rgba) -> (f64, f64, f64) {
    let (rr, gg, bb) = (c.r / 255.0, c.g / 255.0, c.b / 255.0);
    let max = jmax(jmax(rr, gg), bb);
    let min = jmin(jmin(rr, gg), bb);
    let l = (max + min) / 2.0;
    if max == min {
        return (0.0, 0.0, l * 100.0);
    }
    let d = max - min;
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if max == rr {
        (gg - bb) / d + if gg < bb { 6.0 } else { 0.0 }
    } else if max == gg {
        (bb - rr) / d + 2.0
    } else {
        (rr - gg) / d + 4.0
    };
    (h * 60.0, s * 100.0, l * 100.0)
}

/// JavaScript `Number.prototype.toString(16)` (V8 `DoubleToRadixCString`), fractions and all:
/// `(12.5).toString(16)` is `c.8`.
pub fn js_hex(value: f64) -> String {
    js_radix(value, 16)
}

fn next_double(x: f64) -> f64 {
    if x.is_nan() || x == f64::INFINITY {
        return x;
    }
    if x == 0.0 {
        return f64::from_bits(1);
    }
    let bits = x.to_bits();
    f64::from_bits(if x > 0.0 { bits + 1 } else { bits - 1 })
}

pub fn js_radix(value: f64, radix: u32) -> String {
    if value.is_nan() {
        return "NaN".into();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if value == 0.0 {
        return "0".into();
    }
    const CHARS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let radix_f = radix as f64;
    let negative = value < 0.0;
    let value = value.abs();
    let mut integer = value.floor();
    let mut fraction = value - integer;
    let mut delta = 0.5 * (next_double(value) - value);
    delta = delta.max(next_double(0.0));
    let mut frac: Vec<u8> = Vec::new();
    if fraction >= delta {
        loop {
            fraction *= radix_f;
            delta *= radix_f;
            let digit = fraction as u32;
            frac.push(CHARS[digit as usize]);
            fraction -= digit as f64;
            if fraction > 0.5 || (fraction == 0.5 && (digit & 1) == 1) {
                if fraction + delta > 1.0 {
                    loop {
                        let Some(c) = frac.pop() else {
                            integer += 1.0;
                            break;
                        };
                        let d = if c > b'9' { (c - b'a' + 10) as u32 } else { (c - b'0') as u32 };
                        if d + 1 < radix {
                            frac.push(CHARS[(d + 1) as usize]);
                            break;
                        }
                    }
                    break;
                }
            }
            if fraction < delta {
                break;
            }
        }
    }
    // Integer digits (values here are small; V8 pads huge ones with zeros the same way).
    let mut int_digits: Vec<u8> = Vec::new();
    while exponent_of(integer / radix_f) > 0 {
        integer /= radix_f;
        int_digits.push(b'0');
    }
    loop {
        let rem = integer % radix_f;
        int_digits.push(CHARS[rem as usize]);
        integer = (integer - rem) / radix_f;
        if integer <= 0.0 {
            break;
        }
    }
    let mut out = String::new();
    if negative {
        out.push('-');
    }
    out.extend(int_digits.iter().rev().map(|b| *b as char));
    if !frac.is_empty() {
        out.push('.');
        out.extend(frac.iter().map(|b| *b as char));
    }
    out
}

/// V8 `Double::Exponent()`: the binary exponent of the 53-bit integer significand.
fn exponent_of(d: f64) -> i32 {
    let bits = d.to_bits();
    let biased = ((bits >> 52) & 0x7ff) as i32;
    if biased == 0 {
        -1074
    } else {
        biased - 1075
    }
}

/// `x.toString(16).padStart(2, '0')`.
fn hex2(x: f64) -> String {
    let s = js_hex(x);
    if s.chars().count() < 2 {
        format!("{s:0>2}")
    } else {
        s
    }
}

/// `hslToHex`: saturation and lightness clamped to 0-100.
pub fn hsl_to_hex(h: f64, s: f64, l: f64) -> String {
    let sat = jmax(0.0, jmin(100.0, s)) / 100.0;
    let lig = jmax(0.0, jmin(100.0, l)) / 100.0;
    let k = |n: f64| (n + h / 30.0) % 12.0;
    let a = sat * jmin(lig, 1.0 - lig);
    let f = |n: f64| lig - a * jmax(-1.0, jmin(k(n) - 3.0, jmin(9.0 - k(n), 1.0)));
    let hex = |x: f64| hex2(js_round(x * 255.0));
    format!("#{}{}{}", hex(f(0.0)), hex(f(8.0)), hex(f(4.0)))
}

fn adjust_lightness(v: &Value, delta: f64) -> String {
    let (h, s, l) = rgb_to_hsl(to_rgb(v));
    hsl_to_hex(h, s, l + delta)
}

fn adjust_saturation(v: &Value, delta: f64) -> String {
    let (h, s, l) = rgb_to_hsl(to_rgb(v));
    hsl_to_hex(h, s + delta, l)
}

/// `brightness`: perceived brightness 0-255, rounded.
pub fn brightness(v: &Value) -> f64 {
    let c = to_rgb(v);
    js_round((c.r * 299.0 + c.g * 587.0 + c.b * 114.0) / 1000.0)
}

/// `Number(n ?? 0)`.
fn num_or_zero(v: &Value) -> f64 {
    if v.is_nil() {
        0.0
    } else {
        js_number(v)
    }
}

fn luminance(v: &Value) -> f64 {
    let c = to_rgb(v);
    let ch = |x: f64| {
        let s = x / 255.0;
        if s <= 0.03928 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b)
}

pub fn register(e: &mut Engine) {
    e.register_filter("color_to_rgb", |_, v, _| {
        let c = to_rgb(&v);
        Ok(Value::from(if c.a < 1.0 {
            format!("rgba({}, {}, {}, {})", c.r, c.g, c.b, num_to_string(c.a))
        } else {
            format!("rgb({}, {}, {})", c.r, c.g, c.b)
        }))
    });
    e.register_filter("color_to_hex", |_, v, _| Ok(Value::from(ColorDrop::new(&ks(&v)).hex)));
    e.register_filter("color_to_hsl", |_, v, _| {
        let (h, s, l) = rgb_to_hsl(to_rgb(&v));
        Ok(Value::from(format!(
            "hsl({}, {}%, {}%)",
            num_to_string(js_round(h)),
            num_to_string(js_round(s)),
            num_to_string(js_round(l))
        )))
    });
    e.register_filter("color_lighten", |_, v, a| Ok(Value::from(adjust_lightness(&v, num_or_zero(&a.js(0))))));
    e.register_filter("color_darken", |_, v, a| Ok(Value::from(adjust_lightness(&v, -num_or_zero(&a.js(0))))));
    e.register_filter("color_saturate", |_, v, a| Ok(Value::from(adjust_saturation(&v, num_or_zero(&a.js(0))))));
    e.register_filter("color_desaturate", |_, v, a| Ok(Value::from(adjust_saturation(&v, -num_or_zero(&a.js(0))))));
    e.register_filter("color_brightness", |_, v, _| Ok(Value::Num(brightness(&v))));
    e.register_filter("color_extract", |_, v, a| {
        let c = to_rgb(&v);
        let (h, s, l) = rgb_to_hsl(c);
        Ok(Value::Num(match ks(&a.js(0)).as_str() {
            "red" => c.r,
            "green" => c.g,
            "blue" => c.b,
            "alpha" => c.a,
            "hue" => js_round(h),
            "saturation" => js_round(s),
            "lightness" => js_round(l),
            _ => 0.0,
        }))
    });
    e.register_filter("color_modify", |_, v, a| {
        let c = to_rgb(&v);
        let part = ks(&a.js(0));
        let val = js_number(&a.js(1));
        if part == "alpha" {
            return Ok(Value::from(format!("rgba({}, {}, {}, {})", c.r, c.g, c.b, num_to_string(val))));
        }
        let (h, s, l) = rgb_to_hsl(c);
        match part.as_str() {
            "lightness" => return Ok(Value::from(hsl_to_hex(h, s, val))),
            "saturation" => return Ok(Value::from(hsl_to_hex(h, val, l))),
            "hue" => return Ok(Value::from(hsl_to_hex(val, s, l))),
            _ => {}
        }
        // `{ ...rgb, [part.charAt(0)]: v }`: only the first letter counts ('rose' sets red).
        let (mut r, mut g, mut b) = (c.r, c.g, c.b);
        match part.encode_utf16().next() {
            Some(0x72) => r = val,
            Some(0x67) => g = val,
            Some(0x62) => b = val,
            _ => {}
        }
        let clamp = |x: f64| hex2(jmax(0.0, jmin(255.0, x)));
        Ok(Value::from(ColorDrop::new(&format!("#{}{}{}", clamp(r), clamp(g), clamp(b))).hex))
    });
    e.register_filter("color_mix", |_, v, a| {
        let x = to_rgb(&v);
        let y = to_rgb(&a.js(0));
        let wv = a.js(1);
        let w = (if wv.is_nil() { 50.0 } else { js_number(&wv) }) / 100.0;
        let mix = |p: f64, q: f64| hex2(js_round(p * w + q * (1.0 - w)));
        Ok(Value::from(format!("#{}{}{}", mix(x.r, y.r), mix(x.g, y.g), mix(x.b, y.b))))
    });
    e.register_filter("color_contrast", |_, v, a| {
        let (p, q) = (luminance(&v), luminance(&a.js(0)));
        let (hi, lo) = if q > p { (q, p) } else { (p, q) };
        Ok(Value::Num(js_round(((hi + 0.05) / (lo + 0.05)) * 10.0) / 10.0))
    });
    e.register_filter("color_difference", |_, v, a| {
        let (x, y) = (to_rgb(&v), to_rgb(&a.js(0)));
        Ok(Value::Num((x.r - y.r).abs() + (x.g - y.g).abs() + (x.b - y.b).abs()))
    });
    e.register_filter("brightness_difference", |_, v, a| Ok(Value::Num((brightness(&v) - brightness(&a.js(0))).abs())));
}

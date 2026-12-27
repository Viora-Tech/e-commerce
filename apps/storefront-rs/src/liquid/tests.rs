//! Quick checks that run without the parity corpus (`cargo test liquid::`).

use super::engine::Engine;
use super::json::parse_json;
use super::value::{Obj, Value};

fn render(template: &str, env: &str) -> String {
    let engine = Engine::theme(None);
    let Value::Object(env) = parse_json(env).unwrap() else { panic!("env must be an object") };
    let t = engine.parse(template).unwrap();
    engine.render(&t, env.as_ref().clone(), Value::from(Obj::new())).unwrap().html
}

#[test]
fn missing_variables_and_filters_print_nothing() {
    assert_eq!(render("[{{ nope }}][{{ 'a' | nope_filter }}]", "{}"), "[][a]");
}

#[test]
fn liquid_tag_and_loops() {
    let out = render("{% liquid\nfor i in (1..3)\necho i\nendfor\n%}", "{}");
    assert_eq!(out, "123");
}

#[test]
fn numbers_print_like_javascript() {
    assert_eq!(render("{{ 10 | divided_by: 3.0 }} {{ 0.1 | plus: 0.2 }}", "{}"), "3.3333333333333335 0.30000000000000004");
}

#[test]
fn stub_hits_are_recorded() {
    let engine = Engine::theme(None);
    let Some(name) = crate::liquid::filters::stubs::SHOPIFY_FILTERS.first() else { return };
    let t = engine.parse(&format!("{{{{ 100 | {name} }}}}")).unwrap();
    let r = engine.render(&t, Obj::new(), Value::from(Obj::new())).unwrap();
    assert!(r.stub_hits.contains(&format!("filter:{name}")));
}

#[test]
fn money_and_translations_read_the_runtime() {
    use crate::liquid::runtime::ThemeRuntime;
    use std::sync::Arc;
    let engine = Engine::theme(None);
    let t = engine.parse("{{ 249900 | money }}|{{ 249900 | money_with_currency }}|{{ 'a.b' | t: n: 2 }}|{{ 'x.css' | asset_url }}").unwrap();
    let rt = ThemeRuntime {
        currency: "INR".into(),
        locale: crate::liquid::json::parse_json(r#"{"a":{"b":"n={{ n }}"}}"#).unwrap(),
        asset_base: "/cdn/theme/1".into(),
        asset_sums: [("x.css".to_string(), "abc".to_string())].into_iter().collect(),
        ..Default::default()
    };
    let r = engine.render_with(&t, Obj::new(), Value::from(Obj::new()), Some(Arc::new(rt))).unwrap();
    assert_eq!(r.html, "₹2,499|₹2,499 INR|n=2|/cdn/theme/1/x.css?v=abc");
    assert!(r.stub_hits.is_empty());
    assert!(engine.render(&t, Obj::new(), Value::from(Obj::new())).is_err());
}

// ---- Speed work (25 Dec): the shortcuts must not change behaviour ----

#[test]
fn time_limit_still_stops_a_render() {
    use super::context::Context;
    use std::time::{Duration, Instant};
    let engine = Engine::theme(None);
    let mut ctx = Context::new(&engine, Obj::new(), Value::from(Obj::new()));
    // A deadline already gone fails on the very first check, like before.
    ctx.set_deadline(Instant::now() - Duration::from_millis(1));
    assert!(ctx.check_time().is_err());
    // A long loop past the deadline still stops (the clock is read every few nodes).
    let engine = Engine::theme(None);
    let t = engine.parse("{% for i in (1..100000) %}{{ i }}{% endfor %}").unwrap();
    let mut ctx = Context::new(&engine, Obj::new(), Value::from(Obj::new()));
    ctx.set_deadline(Instant::now());
    let mut out = super::engine::Emitter::unbounded();
    let err = super::engine::render_nodes(&t.nodes, &mut ctx, &mut out).unwrap_err();
    assert_eq!(err.kind, super::error::ErrorKind::Limit);
    assert!(out.buf.len() < 1000, "stopped early, wrote {} bytes", out.buf.len());
}

#[test]
fn filter_added_after_parse_is_used() {
    let mut engine = Engine::theme(None);
    let t = engine.parse("{{ 'a' | shout }}{{ 'b' | upcase }}").unwrap();
    assert_eq!(engine.render(&t, Obj::new(), Value::from(Obj::new())).unwrap().html, "aB");
    engine.register_filter("shout", |_, v, _| Ok(Value::from(format!("{}!", super::value::stringify(&v)))));
    assert_eq!(engine.render(&t, Obj::new(), Value::from(Obj::new())).unwrap().html, "a!B");
    // The same parsed template on another engine uses that engine's filters.
    let other = Engine::theme(None);
    assert_eq!(other.render(&t, Obj::new(), Value::from(Obj::new())).unwrap().html, "aB");
}

#[test]
fn shortcuts_print_the_same() {
    let src = "{{ n }}|{{ -0 | times: 1 }}|{{ huge }}|{{ 0.5 }}|{{ big }}|{{ list }}|{{ nil }}{{ empty }}|{{ t }}|{{ 'a<b' | escape }}|{{ 'ab' | escape }}|{% if not x %}nx{% endif %}|{% if n > 2 %}gt{% endif %}|{{ o['k'] }}{{ o.k.size }}|{% for i in list %}{{ forloop.name }}{{ forloop.index }}{% endfor %}|{{ list.first }}{{ list[1] }}{{ list.size }}";
    let out = render(src, r#"{"n": 3, "big": 123456789012345678, "list": [1, 2.5, "x"], "t": true, "o": {"k": "vv"}, "huge": 1e21}"#);
    assert_eq!(out, "3|0|1e+21|0.5|123456789012345680|12.5x||true|a&lt;b|ab|nx|gt|vv2|i-list1i-list2i-list3|12.53");
}

#[test]
fn output_buffer_size_is_remembered() {
    let engine = Engine::theme(None);
    let t = engine.parse("{% for i in (1..50) %}abcdef{% endfor %}").unwrap();
    let a = engine.render(&t, Obj::new(), Value::from(Obj::new())).unwrap().html;
    let b = engine.render(&t, Obj::new(), Value::from(Obj::new())).unwrap().html;
    assert_eq!(a, b);
    assert!(b.capacity() >= 300);
}

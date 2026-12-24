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

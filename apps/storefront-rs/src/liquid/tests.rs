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
    let t = engine.parse("{{ 100 | money }}").unwrap();
    let r = engine.render(&t, Obj::new(), Value::from(Obj::new())).unwrap();
    assert!(r.stub_hits.contains("filter:money"));
}

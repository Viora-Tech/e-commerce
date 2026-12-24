//! The file format against the TS parser's own output (shared fixtures), and the engine rules.

use super::front_matter::parse_front_matter;
use super::section_file::{parse_section_file, scope_class, scope_css};
use serde_json::{json, Value as Json};

fn cases() -> Json {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/theme-format/test/fixtures/cases.json");
    serde_json::from_str(&std::fs::read_to_string(path).expect("cases.json")).expect("cases.json parses")
}

#[test]
fn front_matter_matches_the_ts_parser() {
    let c = cases();
    let list = c["frontMatter"].as_array().unwrap();
    assert!(list.len() >= 9);
    for case in list {
        let r = parse_front_matter(case["text"].as_str().unwrap(), 2);
        let got = json!({"schema": r.schema.to_json(), "errors": r.errors.iter().map(|e| e.to_json()).collect::<Vec<_>>()});
        assert_eq!(got, case["expected"], "front matter case {}", case["name"]);
    }
}

#[test]
fn section_files_match_the_ts_parser() {
    let c = cases();
    for case in c["sectionFiles"].as_array().unwrap() {
        let f = parse_section_file(case["source"].as_str().unwrap());
        let got = json!({
            "schema": f.schema.to_json(),
            "body": f.body,
            "style": f.style,
            "bodyLine": f.body_line,
            "errors": f.errors.iter().map(|e| e.to_json()).collect::<Vec<_>>(),
        });
        assert_eq!(got, case["expected"], "section file case {}", case["name"]);
    }
}

#[test]
fn css_scoping_matches_the_ts_parser() {
    let c = cases();
    for case in c["css"].as_array().unwrap() {
        assert_eq!(scope_css(case["input"].as_str().unwrap(), case["scope"].as_str().unwrap()), case["expected"].as_str().unwrap(), "css case {}", case["name"]);
    }
    for case in c["scopeClass"].as_array().unwrap() {
        assert_eq!(scope_class(case["input"].as_str().unwrap()), case["expected"].as_str().unwrap());
    }
}

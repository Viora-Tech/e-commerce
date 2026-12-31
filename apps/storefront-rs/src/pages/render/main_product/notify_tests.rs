use super::*;
use serde_json::json;

#[test]
fn settings_parse_as_zod_does() {
    let d = parse(None);
    assert!(d.enabled && !d.whatsapp_enabled && d.ask_phone);
    assert_eq!((d.display.as_str(), d.show_on.as_str(), d.button_style.as_str()), ("popup", "all", "theme"));
    assert_eq!(d.popup_description, POPUP_DESCRIPTION);
    // Words are trimmed; a field that breaks the schema gives every default.
    let s = parse(Some(&json!({ "popupHeading": "  Hi  ", "display": "inline", "enabled": false })));
    assert_eq!((s.popup_heading.as_str(), s.display.as_str(), s.enabled), ("Hi", "inline", false));
    for bad in [
        json!({ "display": "inline", "buttonBackground": "#fff" }),
        json!({ "display": "inline", "enabled": null }),
        json!({ "display": "inline", "buttonText": "x".repeat(61) }),
        json!({ "display": "inline", "productIds": ["not-a-uuid"] }),
        json!({ "display": "inline", "batchSize": 0 }),
        json!({ "display": "inline", "title": 5 }),
        json!([1]),
    ] {
        assert_eq!(parse(Some(&bad)), d, "{bad}");
    }
    // 60 characters after trimming is fine.
    assert_eq!(parse(Some(&json!({ "buttonText": format!(" {} ", "x".repeat(60)) }))).button_text.len(), 60);
    let p = "01a1a2b9-56cc-751c-964a-3256fe14ec7b";
    assert_eq!(parse(Some(&json!({ "productIds": [p] }))).product_ids, vec![p.to_string()]);
}

#[test]
fn campaign_shows_on() {
    let p = "01a1a2b9-56cc-751c-964a-3256fe14ec7b";
    let c = "01a1a2b9-56cc-751c-964a-3256fe14ec7c";
    let all = parse(None);
    assert!(shows_on(&all, p, &[]));
    let off = parse(Some(&json!({ "enabled": false })));
    assert!(!shows_on(&off, p, &[]));
    let products = parse(Some(&json!({ "showOn": "products", "productIds": [p] })));
    assert!(shows_on(&products, p, &[]) && !shows_on(&products, c, &[]));
    let cols = parse(Some(&json!({ "showOn": "collections", "collectionIds": [c] })));
    assert!(shows_on(&cols, p, &[c.to_string()]) && !shows_on(&cols, p, &[]));
}

#[test]
fn widget_falls_back_to_the_defaults() {
    let w = widget_of(&parse(Some(&json!({ "submitText": "", "disclaimer": "", "buttonRadius": "full", "buttonStyle": "custom" }))));
    assert_eq!(w.button_text, DEFAULT_BUTTON_TEXT);
    assert_eq!(w.submit_text, SUBMIT_TEXT);
    assert_eq!(w.disclaimer, "");
    assert_eq!(w.button_radius, "999rem");
    assert!(w.custom && w.popup && !w.newsletter);
}

#[test]
fn describe_names_the_variant() {
    let t = "When {product} is back";
    assert_eq!(describe(t, "Pad", "Black"), "When Pad - Black is back");
    assert_eq!(describe(t, "Pad", "Default Title"), "When Pad is back");
    assert_eq!(describe(t, "Pad", "Default"), "When Pad is back");
    assert_eq!(describe(t, "", ""), "When  is back");
}

#[test]
fn whatsapp_and_newsletter_go_to_next() {
    let w = widget_of(&parse(None));
    assert_eq!(Notify { whatsapp: false, widget: w.clone() }.unsupported(), None);
    assert_eq!(Notify { whatsapp: true, widget: w.clone() }.unsupported(), Some("main-product:notify-whatsapp"));
    let news = widget_of(&parse(Some(&json!({ "newsletter": "ask" }))));
    assert_eq!(Notify { whatsapp: false, widget: news }.unsupported(), Some("main-product:notify-newsletter"));
}

/// The inline form, written as React writes `NotifyMeFields` (idle) in the sold-out panel.
#[test]
fn inline_form_html() {
    let n = Notify { whatsapp: false, widget: widget_of(&parse(Some(&json!({ "display": "inline", "disclaimer": "Only once's" })))) };
    assert_eq!(
        form_html(&n, "Pad", "v1", "Black"),
        "<form class=\"product-notify__form\" noValidate=\"\" action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"><div class=\"product-notify__fields\"><div class=\"product-notify__field\"><label class=\"product-notify__label\" for=\"notify-me-email-v1\">Email</label><input id=\"notify-me-email-v1\" class=\"product-notify__input\" type=\"email\" autoComplete=\"email\" placeholder=\"Email\" name=\"email\" value=\"\"/></div></div><button class=\"btn btn--primary product-notify__submit\" type=\"submit\"><span>Notify me</span></button><p class=\"product-notify__note text-caption\">Only once&#x27;s</p></form>"
    );
}

//! Fragment cache hooks: keep the HTML of a render (a section, a snippet call) and reuse it when
//! the same template is rendered again with the same inputs.
//!
//! Only the API and its rules live here; nothing in page serving uses it yet (pages/** decides
//! where it pays off and what the key holds). The rules:
//!
//! - The caller builds the key from everything the output depends on: the theme version, the
//!   template's name, and the inputs (section id and settings, the resource's id and
//!   `updated_at`, market, locale, currency...). The key is kept whole (no hash), so two
//!   different inputs can never share an entry.
//! - A render that read the clock (`'now' | date`), the signed-in customer or the cart is never
//!   stored (`Rendered::clock_read`, `customer_read`, `cart_read`): its HTML is per moment or
//!   per shopper.
//! - A render that reached a stub (a Shopify filter or tag not ported yet) is not stored either,
//!   so the parity report keeps seeing those hits.
//! - A hit gives back the stored HTML and the fonts the render asked for (the layout loads them).

use super::engine::{Engine, Rendered, Template};
use super::error::Result;
use super::value::{Obj, Value};
use indexmap::IndexMap;
use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

/// What a cached render left behind.
#[derive(Clone, Debug, PartialEq)]
pub struct Fragment {
    pub html: Arc<str>,
    pub fonts: Vec<String>,
}

/// Where fragments are kept (memory, Redis/Dragonfly later). Must be safe to share.
pub trait FragmentCache: Send + Sync {
    fn get(&self, key: &str) -> Option<Fragment>;
    fn put(&self, key: String, fragment: Fragment);
}

/// May this render's output be reused for another request with the same key?
pub fn cacheable(r: &Rendered) -> bool {
    !r.clock_read && !r.customer_read && !r.cart_read && r.stub_hits.is_empty()
}

/// A small in-memory cache: at most `capacity` entries, the oldest stored is dropped first.
pub struct MemoryFragmentCache {
    capacity: usize,
    entries: Mutex<IndexMap<String, Fragment>>,
}

impl MemoryFragmentCache {
    pub fn new(capacity: usize) -> Self {
        MemoryFragmentCache { capacity: capacity.max(1), entries: Mutex::new(IndexMap::new()) }
    }
    pub fn len(&self) -> usize {
        self.entries.lock().map(|e| e.len()).unwrap_or(0)
    }
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
    /// Drops every entry whose key starts with `prefix` (a theme version that was replaced).
    pub fn forget_prefix(&self, prefix: &str) {
        if let Ok(mut e) = self.entries.lock() {
            e.retain(|k, _| !k.starts_with(prefix));
        }
    }
}

impl FragmentCache for MemoryFragmentCache {
    fn get(&self, key: &str) -> Option<Fragment> {
        self.entries.lock().ok()?.get(key).cloned()
    }
    fn put(&self, key: String, fragment: Fragment) {
        let Ok(mut e) = self.entries.lock() else { return };
        e.shift_remove(&key);
        while e.len() >= self.capacity {
            e.shift_remove_index(0);
        }
        e.insert(key, fragment);
    }
}

impl Engine {
    /// `render_with`, but first looks for `key` in `cache`; a miss renders and stores the result
    /// when `cacheable`. A hit returns the stored HTML and fonts with no reads marked.
    pub fn render_cached(
        &self,
        cache: &dyn FragmentCache,
        key: &str,
        tpl: &Template,
        env: Obj,
        globals: Value,
        runtime: Option<Arc<dyn std::any::Any + Send + Sync>>,
    ) -> Result<Rendered> {
        if let Some(f) = cache.get(key) {
            return Ok(Rendered {
                html: f.html.to_string(),
                stub_hits: BTreeSet::new(),
                clock_read: false,
                fonts: f.fonts,
                customer_read: false,
                cart_read: false,
            });
        }
        let r = self.render_with(tpl, env, globals, runtime)?;
        if cacheable(&r) {
            cache.put(key.to_string(), Fragment { html: Arc::from(r.html.as_str()), fonts: r.fonts.clone() });
        }
        Ok(r)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::liquid::json::parse_json;

    fn env(json: &str) -> Obj {
        match parse_json(json).unwrap() {
            Value::Object(o) => o.as_ref().clone(),
            _ => Obj::new(),
        }
    }

    #[test]
    fn hit_returns_the_stored_html() {
        let engine = Engine::theme(None);
        let cache = MemoryFragmentCache::new(8);
        let t = engine.parse("<h1>{{ title | upcase }}</h1>").unwrap();
        let g = || Value::from(Obj::new());
        let a = engine.render_cached(&cache, "v1:hero:a", &t, env(r#"{"title":"glass"}"#), g(), None).unwrap();
        assert_eq!(a.html, "<h1>GLASS</h1>");
        assert_eq!(cache.len(), 1);
        // Same key: the stored HTML, even though the inputs given now differ (the key is the contract).
        let b = engine.render_cached(&cache, "v1:hero:a", &t, env(r#"{"title":"other"}"#), g(), None).unwrap();
        assert_eq!(b.html, "<h1>GLASS</h1>");
        // Another key renders again.
        let c = engine.render_cached(&cache, "v1:hero:b", &t, env(r#"{"title":"other"}"#), g(), None).unwrap();
        assert_eq!(c.html, "<h1>OTHER</h1>");
        assert_eq!(cache.len(), 2);
        cache.forget_prefix("v1:");
        assert!(cache.is_empty());
    }

    #[test]
    fn clock_customer_and_cart_renders_are_not_stored() {
        let engine = Engine::theme(None);
        let cache = MemoryFragmentCache::new(8);
        let g = || Value::from(Obj::new());
        for (i, src) in ["{{ 'now' | date: '%Y' }}", "{{ customer.name }}", "{{ cart.item_count }}"].iter().enumerate() {
            let t = engine.parse(src).unwrap();
            let r = engine.render_cached(&cache, &format!("k{i}"), &t, Obj::new(), g(), None).unwrap();
            assert!(!cacheable(&r), "{src}");
        }
        assert!(cache.is_empty());
    }

    #[test]
    fn oldest_entry_goes_first() {
        let cache = MemoryFragmentCache::new(2);
        let f = |s: &str| Fragment { html: Arc::from(s), fonts: Vec::new() };
        cache.put("a".into(), f("A"));
        cache.put("b".into(), f("B"));
        cache.put("c".into(), f("C"));
        assert_eq!(cache.get("a"), None);
        assert_eq!(cache.get("b").map(|x| x.html.to_string()), Some("B".into()));
        assert_eq!(cache.get("c").map(|x| x.html.to_string()), Some("C".into()));
    }
}

//! The Liquid side: our storefront's own Rust Liquid engine (`apps/storefront-rs/src/liquid`),
//! set up the way the storefront does (`Engine::theme`, snippets through a `PartialSource`,
//! parsed once and cached inside the engine, a `ThemeRuntime` for money and `t`).

use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::{Engine, Obj, PartialSource, Template, Value};
use crate::theme::{wrap, Theme};
use serde::Deserialize;
use serde_json::Value as Json;
use std::any::Any;
use std::collections::HashMap;
use std::sync::Arc;

pub struct LiquidSide {
    pub engine: Engine,
    sections: HashMap<String, Template>,
    globals: Value,
    runtime: Arc<dyn Any + Send + Sync>,
}

fn to_value(j: &Json) -> Value {
    Value::deserialize(j).unwrap_or(Value::Undefined)
}

impl LiquidSide {
    /// Engine with filters and tags registered, globals and runtime ready; nothing parsed.
    pub fn setup(theme: &Theme) -> Self {
        let snippets: HashMap<String, String> = theme.liquid.snippets.iter().cloned().collect();
        let partials: Arc<dyn PartialSource> = Arc::new(snippets);
        let engine = Engine::theme(Some(partials));
        let mut g = Obj::new();
        g.insert("shop", to_value(&theme.data["store"]));
        g.insert("products", to_value(&theme.data["products"]));
        g.insert("collections", to_value(&theme.data["collections"]));
        let runtime = ThemeRuntime { locale: to_value(&theme.locale), currency: "INR".into(), ..Default::default() };
        LiquidSide { engine, sections: HashMap::new(), globals: Value::Object(Arc::new(g)), runtime: Arc::new(runtime) }
    }

    /// Setup plus every section parsed (snippets are parsed on first use, then kept).
    pub fn new(theme: &Theme) -> Result<Self, String> {
        let mut side = Self::setup(theme);
        for s in &theme.liquid.sections {
            let tpl = side.engine.parse(&s.body).map_err(|e| format!("liquid parse {}: {e}", s.kind))?;
            side.sections.insert(s.kind.clone(), tpl);
        }
        Ok(side)
    }

    /// One section instance (`{id, type, settings, blocks}`), wrapped like the storefront does.
    pub fn render_section(&self, inst: &Json) -> Result<String, String> {
        let kind = inst["type"].as_str().unwrap_or("");
        let tpl = self.sections.get(kind).ok_or(format!("liquid: no section {kind}"))?;
        let mut env = Obj::new();
        env.insert("section", to_value(inst));
        let r = self
            .engine
            .render_with(tpl, env, self.globals.clone(), Some(self.runtime.clone()))
            .map_err(|e| format!("liquid render {kind}: {e}"))?;
        Ok(wrap(inst["id"].as_str().unwrap_or(""), &r.html))
    }

    pub fn render_page(&self, page: &Json) -> Result<String, String> {
        let parts: Result<Vec<String>, String> = crate::theme::visible(page).map(|s| self.render_section(s)).collect();
        Ok(parts?.join("\n"))
    }
}

//! The state of one render: variable scopes, registers (`cycle`, `for ... offset: continue`),
//! `break`/`continue`, limits, and the per-request runtime Shopify filters read.
//! Lookup order is LiquidJS's: scopes (innermost first), then the render's environment, then
//! globals. `assign` and `capture` write the bottom scope; `increment` writes the environment.

use super::engine::Engine;
use super::error::{Error, Result};
use super::value::*;
use std::any::Any;
use std::cell::Cell;
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;
use std::time::Instant;

pub struct Context<'e> {
    pub engine: &'e Engine,
    pub(crate) scopes: Vec<Obj>,
    /// Emptied scope lists kept for the next `isolated` call (one per `{% render %}`).
    spare_scopes: Vec<Vec<Obj>>,
    pub(crate) environments: Obj,
    pub globals: Value,
    pub(crate) registers: HashMap<String, Value>,
    pub(crate) cycles: HashMap<String, usize>,
    pub break_called: bool,
    pub continue_called: bool,
    deadline: Option<Instant>,
    /// Calls to `check_time` so far; the clock is read on the first and every
    /// `CLOCK_EVERY`-th one (reading it before every node cost ~10% of a render).
    ticks: Cell<u32>,
    memory: f64,
    pub(crate) depth: usize,
    /// Stub filters and tags (not ported yet) this render reached; the parity runner reports them.
    pub stub_hits: BTreeSet<String>,
    /// Per-request data for Shopify filters and tags (locale, money format, asset URLs, hooks):
    /// the Rust side of `_rt` in `engine.ts`. Each extension downcasts to its own type.
    pub runtime: Option<Arc<dyn Any + Send + Sync>>,
    /// The render read the clock (`'now' | date`): a cache keeps its output only briefly
    /// (TS `LiquidRuntime.onClock`).
    pub clock_read: bool,
    /// Font handles `font_face`/`font_url` asked for, first use first (TS `LiquidRuntime.fonts`);
    /// the layout loads them.
    pub fonts: Vec<String>,
    /// The render read the `customer` global (TS `onCustomer`, `renderGlobals` in render.ts): its
    /// output depends on who is signed in. Set when a template's root lookup reaches the globals
    /// for `customer` (a scope variable of that name does not count, like LiquidJS `findScope`).
    pub customer_read: Cell<bool>,
    /// The render read the `cart` global (storefront `traceCartReads`): its output depends on the
    /// shopper's cart. Marked on the root lookup, so a bare `{% if cart %}` counts too (TS marks
    /// only property reads: Rust errs towards not caching).
    pub cart_read: Cell<bool>,
    /// The section renderer's callbacks for `section`, `sections`, `content_for` and app blocks
    /// (`tags/sections.rs`); `None` prints nothing for them, like TS with no hooks in `_rt`.
    pub hooks: Option<Arc<dyn super::tags::sections::LiquidHooks>>,
}

/// `check_time` reads the clock on its first call and then once every this many calls.
const CLOCK_EVERY: u32 = 32;

/// Nesting cap for `render`/`include` (LiquidJS has none and overflows the stack).
const MAX_DEPTH: usize = 64;

impl<'e> Context<'e> {
    pub fn new(engine: &'e Engine, env: Obj, globals: Value) -> Self {
        Context {
            engine,
            scopes: vec![Obj::new()],
            spare_scopes: Vec::new(),
            environments: env,
            globals,
            registers: HashMap::new(),
            cycles: HashMap::new(),
            break_called: false,
            continue_called: false,
            deadline: Some(Instant::now() + engine.limits.render_time),
            ticks: Cell::new(0),
            memory: 0.0,
            depth: 0,
            stub_hits: BTreeSet::new(),
            runtime: None,
            clock_read: false,
            fonts: Vec::new(),
            customer_read: Cell::new(false),
            cart_read: Cell::new(false),
            hooks: None,
        }
    }

    /// Caps this render's time at `at` (the page budget: `min(renderMs, pageMs left)`).
    pub fn set_deadline(&mut self, at: Instant) {
        self.deadline = Some(at);
    }

    /// A nested render's context (a static section or theme block inside this render): new
    /// scopes, the same deadline, runtime and hooks, one level deeper (`renderBounded` nested).
    /// Fold it back with `absorb` when it is done.
    pub fn nested(&self, env: Obj, globals: Value) -> Context<'e> {
        let mut c = Context::new(self.engine, env, globals);
        c.deadline = self.deadline;
        c.runtime = self.runtime.clone();
        c.hooks = self.hooks.clone();
        c.depth = self.depth + 1;
        c
    }

    /// Takes what a nested render noted (stub hits, clock reads, fonts) into this one.
    pub fn absorb(&mut self, child: Context<'_>) {
        self.stub_hits.extend(child.stub_hits);
        self.clock_read |= child.clock_read;
        self.customer_read.set(self.customer_read.get() | child.customer_read.get());
        self.cart_read.set(self.cart_read.get() | child.cart_read.get());
        for f in child.fonts {
            if !self.fonts.contains(&f) {
                self.fonts.push(f);
            }
        }
    }

    pub fn runtime<T: 'static>(&self) -> Option<&T> {
        self.runtime.as_ref().and_then(|r| r.downcast_ref::<T>())
    }

    /// The render time limit. Same limit and error as before, but the clock is read only on the
    /// first call and every `CLOCK_EVERY`-th call after it, so a render that runs past its
    /// deadline stops at most `CLOCK_EVERY` nodes later.
    pub fn check_time(&self) -> Result<()> {
        let t = self.ticks.get();
        self.ticks.set(t.wrapping_add(1));
        if t % CLOCK_EVERY != 0 {
            return Ok(());
        }
        if let Some(d) = self.deadline {
            if Instant::now() > d {
                return Err(Error::limit("template render limit exceeded"));
            }
        }
        Ok(())
    }

    /// LiquidJS `memoryLimit.use`: rough units, so a template cannot build a huge range or string.
    pub fn use_memory(&mut self, count: f64) -> Result<()> {
        if count > 0.0 {
            if self.memory + count > self.engine.limits.memory as f64 {
                return Err(Error::limit("memory alloc limit exceeded"));
            }
            self.memory += count;
        }
        Ok(())
    }

    /// Notes that a stub (a filter or tag not ported yet) ran.
    pub fn hit_stub(&mut self, name: &str) {
        if !self.stub_hits.contains(name) {
            self.stub_hits.insert(name.to_string());
        }
    }

    pub fn push(&mut self, scope: Obj) {
        self.scopes.push(scope);
    }
    pub fn pop(&mut self) -> Option<Obj> {
        self.scopes.pop()
    }
    pub fn top_mut(&mut self) -> &mut Obj {
        if self.scopes.is_empty() {
            self.scopes.push(Obj::new());
        }
        let last = self.scopes.len() - 1;
        &mut self.scopes[last]
    }
    /// `ctx.bottom()`: where `assign` and `capture` write.
    pub fn assign(&mut self, key: &str, value: Value) {
        if self.scopes.is_empty() {
            self.scopes.push(Obj::new());
        }
        self.scopes[0].set(key, value);
    }
    pub fn environments_mut(&mut self) -> &mut Obj {
        &mut self.environments
    }
    pub fn register(&self, key: &str) -> Option<&Value> {
        self.registers.get(key)
    }
    pub fn set_register(&mut self, key: &str, value: Value) {
        self.registers.insert(key.to_string(), value);
    }

    /// A variable path from the scopes (`product.title` → `["product", "title"]`).
    pub fn get(&self, keys: &[Value]) -> Value {
        let Some(first) = keys.first() else { return Value::Undefined };
        let name = key_str(first);
        let base = self.lookup_root(&name);
        let mut v = base;
        for k in &keys[1..] {
            v = read_property(&v, k);
        }
        v
    }

    /// The first segment, read from the scope that has it (LiquidJS `findScope` + `readProperty`).
    fn lookup_root(&self, name: &str) -> Value {
        for s in self.scopes.iter().rev() {
            if let Some(v) = s.get(name) {
                return v.clone();
            }
        }
        if let Some(v) = self.environments.get(name) {
            return v.clone();
        }
        match name {
            "customer" => self.customer_read.set(true),
            "cart" => self.cart_read.set(true),
            _ => {}
        }
        match &self.globals {
            Value::Object(g) => match g.get(name) {
                Some(v) => v.clone(),
                // `{{ size }}` with no such variable reads the globals object's key count
                // (LiquidJS `readSize`); TS globals also hold `_rt`, counted by
                // `Engine::hidden_globals`. Live themes print this (Glide's icon sizes).
                None if name == "size" => Value::Num((g.len() + self.engine.hidden_globals) as f64),
                None => Value::Undefined,
            },
            other => read_property(other, &Value::from(name)),
        }
    }

    /// A path read from a value (`(expr).a.b`, `map: 'a.b'`).
    pub fn get_from(&self, base: Value, keys: &[Value]) -> Value {
        let mut v = base;
        for k in keys {
            v = read_property(&v, k);
        }
        v
    }

    /// Runs `f` with fresh scopes, environment and registers, globals kept: how `{% render %}`
    /// isolates a snippet (LiquidJS `ctx.spawn()`).
    pub fn isolated<R>(&mut self, bottom: Obj, f: impl FnOnce(&mut Self) -> Result<R>) -> Result<R> {
        if self.depth >= MAX_DEPTH {
            return Err(Error::limit("render nested too deep"));
        }
        let mut fresh = self.spare_scopes.pop().unwrap_or_default();
        fresh.push(bottom);
        let scopes = std::mem::replace(&mut self.scopes, fresh);
        let env = std::mem::take(&mut self.environments);
        let regs = std::mem::take(&mut self.registers);
        let cycles = std::mem::take(&mut self.cycles);
        let (b, c) = (self.break_called, self.continue_called);
        self.break_called = false;
        self.continue_called = false;
        self.depth += 1;
        let out = f(self);
        self.depth -= 1;
        let mut used = std::mem::replace(&mut self.scopes, scopes);
        used.clear();
        self.spare_scopes.push(used);
        self.environments = env;
        self.registers = regs;
        self.cycles = cycles;
        self.break_called = b;
        self.continue_called = c;
        out
    }

    pub fn enter(&mut self) -> Result<()> {
        if self.depth >= MAX_DEPTH {
            return Err(Error::limit("render nested too deep"));
        }
        self.depth += 1;
        Ok(())
    }
    pub fn leave(&mut self) {
        self.depth = self.depth.saturating_sub(1);
    }
}

/// A canonical array index in `key`, for reading arrays and strings by a string key.
fn index_key(key: &str) -> Option<usize> {
    if key.is_empty() || (key.len() > 1 && key.starts_with('0')) || !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    key.parse().ok()
}

/// LiquidJS `readProperty` with `ownPropertyOnly: true`.
pub fn read_property(obj: &Value, key: &Value) -> Value {
    if let Value::Str(k) = key {
        return read_property_str(obj, k);
    }
    let key = to_value(key);
    if obj.is_nil() {
        return obj.clone();
    }
    match obj {
        Value::Drop(d) => return d.get(&key_string(&key)),
        Value::Lit(_) => return Value::Undefined,
        _ => {}
    }
    if let (Value::Array(a), Value::Num(n)) = (obj, &key) {
        let len = a.len() as f64;
        let idx = if *n < 0.0 { len + n } else { *n };
        if idx >= 0.0 && idx.fract() == 0.0 && idx < len {
            return a[idx as usize].clone();
        }
        return Value::Undefined;
    }
    read_property_str(obj, &key_string(&key))
}

/// `read_property` with a string key (a `.name` segment): no key copy.
pub fn read_property_str(obj: &Value, k: &str) -> Value {
    if obj.is_nil() {
        return obj.clone();
    }
    match obj {
        Value::Drop(d) => return d.get(k),
        Value::Lit(_) => return Value::Undefined,
        _ => {}
    }
    let own = match obj {
        Value::Object(o) => o.get(k).cloned(),
        Value::Array(a) => match k {
            "length" => Some(Value::Num(a.len() as f64)),
            _ => index_key(&k).and_then(|i| a.get(i).cloned()),
        },
        Value::Str(s) => match k {
            "length" => Some(Value::Num(utf16_len(s) as f64)),
            _ => index_key(&k).and_then(|i| {
                let unit = s.encode_utf16().nth(i)?;
                Some(Value::from(String::from_utf16_lossy(&[unit])))
            }),
        },
        _ => None,
    };
    let value = own.unwrap_or(Value::Undefined);
    match k {
        "size" => match obj {
            Value::Object(o) => match o.get("size") {
                Some(v) if !matches!(v, Value::Undefined) => v.clone(),
                _ => Value::Num(o.len() as f64),
            },
            Value::Array(a) => Value::Num(a.len() as f64),
            Value::Str(s) => Value::Num(utf16_len(s) as f64),
            _ => Value::Undefined,
        },
        "first" => match obj {
            Value::Array(a) => a.first().cloned().unwrap_or_default(),
            _ => value,
        },
        "last" => match obj {
            Value::Array(a) => a.last().cloned().unwrap_or_default(),
            _ => value,
        },
        _ => value,
    }
}

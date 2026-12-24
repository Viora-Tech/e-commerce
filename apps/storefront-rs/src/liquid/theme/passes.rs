//! What a page's renders share: the multi-pass data loop (`renderUntilComplete` in
//! `packages/core/src/theme-import/render.ts`), the page's render time budget
//! (`RenderBudget` + `LIQUID_LIMITS.pageMs` in `engine.ts` `renderBounded`) and what the renders
//! read that decides caching (`RenderTrace`, `keepable`, `renderTtl` in
//! `apps/storefront/src/lib/liquid-cache.ts`).

use crate::liquid::error::{Error, Result};
use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Passes before a render settles for what it has (a chain of lookups deeper than this is rare).
pub const MAX_PASSES: usize = 5;

/// Milliseconds all the renders of one page may take together (layout, every section, every
/// pass): one request can never hold a worker longer than this (`LIQUID_LIMITS.pageMs`).
pub const PAGE_TIME: Duration = Duration::from_millis(6_000);

pub type FillError = Box<dyn std::error::Error + Send + Sync>;

/// The page's lazy data, seen from the render loop: `LazyData::missing` and `DataCache::fill`
/// (with the page's transaction). The page-data layer implements it.
pub trait PassData: Send + Sync {
    /// Some read since the last fill missed.
    fn missing(&self) -> bool;
    /// Loads every noted miss (one batched query per kind).
    fn fill(&self) -> Pin<Box<dyn Future<Output = std::result::Result<(), FillError>> + Send + '_>>;
}

/// Data that is all there (or a render with no lazy data): one pass.
pub struct Complete;

impl PassData for Complete {
    fn missing(&self) -> bool {
        false
    }
    fn fill(&self) -> Pin<Box<dyn Future<Output = std::result::Result<(), FillError>> + Send + '_>> {
        Box::pin(async { Ok(()) })
    }
}

/// `renderUntilComplete`: renders synchronously until the data has everything the template asked
/// for. Each pass notes what was missing, `fill` loads it, the next pass has it. A pass that
/// fails while data is still missing is retried (the failure may come from the missing value);
/// a failure with nothing missing is the answer. After `MAX_PASSES` fills, one last pass renders
/// with what there is.
pub async fn render_until_complete<T>(data: &dyn PassData, mut pass: impl FnMut() -> Result<T>) -> Result<T> {
    for _ in 0..MAX_PASSES {
        let out = pass();
        if !data.missing() {
            return out;
        }
        data.fill().await.map_err(|e| Error::render(format!("theme data load failed: {e}")))?;
    }
    pass()
}

/// Render time one page has used (`RenderBudget`), shared by every render it makes. Nested
/// renders (a static section or theme block inside a section) count once, inside their outer
/// render, because they share its deadline.
#[derive(Default)]
pub struct RenderBudget {
    spent: Mutex<Duration>,
}

impl RenderBudget {
    pub fn new() -> Self {
        Self::default()
    }

    /// Time this page has used so far.
    pub fn spent(&self) -> Duration {
        *self.spent.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Starts an outermost render: its deadline is `render_limit` from now, or what is left of
    /// the page's time if that is less. Fails when the page has none left (TS
    /// `LiquidBudgetError('this page used up its theme render time')`).
    pub fn start(&self, render_limit: Duration) -> Result<(Instant, Instant)> {
        let now = Instant::now();
        let left = PAGE_TIME.saturating_sub(self.spent());
        if left.is_zero() {
            return Err(Error::limit("this page used up its theme render time"));
        }
        Ok((now, now + render_limit.min(left)))
    }

    /// Ends an outermost render started at `started`.
    pub fn finish(&self, started: Instant) {
        let mut s = self.spent.lock().unwrap_or_else(|e| e.into_inner());
        *s += started.elapsed();
    }

    /// Adds time directly (tests; a page that wants to count other work).
    pub fn add(&self, d: Duration) {
        let mut s = self.spent.lock().unwrap_or_else(|e| e.into_inner());
        *s += d;
    }
}

/// What renders read besides their inputs (`RenderTrace`): a cache uses it to decide whether
/// and how long a render may be kept.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct RenderTrace {
    /// Read the `cart` global.
    pub cart: bool,
    /// Read the `customer` global (signed in or nil).
    pub customer: bool,
    /// Read the clock (`'now' | date`).
    pub clock: bool,
    /// Failed, or ran out of passes before every value had loaded.
    pub failed: bool,
}

/// A failed render is kept this long: long enough to spare the CPU, short enough to recover.
pub const FAILED_TTL: Duration = Duration::from_millis(30_000);
/// A render that shows the time is kept this long.
pub const CLOCK_TTL: Duration = Duration::from_millis(60_000);

impl RenderTrace {
    pub fn merge(&mut self, other: RenderTrace) {
        self.cart |= other.cart;
        self.customer |= other.customer;
        self.clock |= other.clock;
        self.failed |= other.failed;
    }

    /// `keepable`: a fresh render may be kept unless it read a non-empty cart or a signed-in
    /// shopper (a shopper's own cart, name or email is never cached).
    pub fn keepable(&self, cart_empty: bool, signed_in: bool) -> bool {
        (!self.cart || cart_empty) && (!self.customer || !signed_in)
    }

    /// `servable`: a cached render can go to this shopper (cart-reading ones only with an empty
    /// cart, customer-reading ones only signed out: what each was rendered with).
    pub fn servable(&self, cart_empty: bool, signed_out: bool) -> bool {
        (!self.cart || cart_empty) && (!self.customer || signed_out)
    }

    /// `renderTtl`: briefly when it failed or shows the time, else `default`.
    pub fn ttl(&self, default: Duration) -> Duration {
        if self.failed {
            default.min(FAILED_TTL)
        } else if self.clock {
            default.min(CLOCK_TTL)
        } else {
            default
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    struct Counting {
        /// Misses left: each fill clears one.
        misses: AtomicUsize,
        fills: AtomicUsize,
    }

    impl PassData for Counting {
        fn missing(&self) -> bool {
            self.misses.load(Ordering::SeqCst) > 0
        }
        fn fill(&self) -> Pin<Box<dyn Future<Output = std::result::Result<(), FillError>> + Send + '_>> {
            Box::pin(async move {
                self.fills.fetch_add(1, Ordering::SeqCst);
                let _ = self.misses.try_update(Ordering::SeqCst, Ordering::SeqCst, |m| m.checked_sub(1));
                Ok(())
            })
        }
    }

    fn block_on<F: Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread().build().unwrap().block_on(f)
    }

    #[test]
    fn passes_until_nothing_is_missing() {
        let d = Counting { misses: AtomicUsize::new(2), fills: AtomicUsize::new(0) };
        let passes = AtomicUsize::new(0);
        let out = block_on(render_until_complete(&d, || Ok(passes.fetch_add(1, Ordering::SeqCst) + 1))).unwrap();
        assert_eq!((out, d.fills.load(Ordering::SeqCst)), (3, 2));
    }

    #[test]
    fn settles_after_max_passes() {
        let d = Counting { misses: AtomicUsize::new(100), fills: AtomicUsize::new(0) };
        let passes = AtomicUsize::new(0);
        let out = block_on(render_until_complete(&d, || Ok(passes.fetch_add(1, Ordering::SeqCst) + 1))).unwrap();
        // 5 passes with a fill after each, then one last pass.
        assert_eq!((out, d.fills.load(Ordering::SeqCst)), (MAX_PASSES + 1, MAX_PASSES));
    }

    #[test]
    fn a_failure_while_data_is_missing_is_retried() {
        let d = Arc::new(Counting { misses: AtomicUsize::new(1), fills: AtomicUsize::new(0) });
        let passes = AtomicUsize::new(0);
        let out = block_on(render_until_complete(&*d, || {
            if passes.fetch_add(1, Ordering::SeqCst) == 0 {
                Err(Error::render("nil product"))
            } else {
                Ok("ok")
            }
        }));
        assert_eq!(out.unwrap(), "ok");
        // With nothing missing a failure is final.
        let none = block_on(render_until_complete(&Complete, || -> Result<()> { Err(Error::render("bad")) }));
        assert!(none.is_err());
    }

    #[test]
    fn page_budget_runs_out() {
        let b = RenderBudget::new();
        let (_, deadline) = b.start(Duration::from_millis(2_000)).unwrap();
        assert!(deadline <= Instant::now() + Duration::from_millis(2_000));
        b.add(Duration::from_millis(5_500));
        // 500 ms left: the deadline is capped by the page, not the pass.
        let (now, deadline) = b.start(Duration::from_millis(2_000)).unwrap();
        assert!(deadline - now <= Duration::from_millis(500));
        b.add(Duration::from_millis(600));
        assert_eq!(b.start(Duration::from_millis(2_000)).unwrap_err().message, "this page used up its theme render time");
    }

    #[test]
    fn trace_decides_caching() {
        let t = RenderTrace { customer: true, ..Default::default() };
        assert!(t.keepable(false, false));
        assert!(!t.keepable(true, true));
        let c = RenderTrace { cart: true, clock: true, ..Default::default() };
        assert!(!c.keepable(false, false));
        assert_eq!(c.ttl(Duration::from_secs(600)), CLOCK_TTL);
        let f = RenderTrace { failed: true, clock: true, ..Default::default() };
        assert_eq!(f.ttl(Duration::from_secs(600)), FAILED_TTL);
        assert_eq!(RenderTrace::default().ttl(Duration::from_secs(600)), Duration::from_secs(600));
    }
}

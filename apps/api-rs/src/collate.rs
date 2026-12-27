//! Copied from storefront-rs (pages/data/collate.rs). JavaScript `localeCompare` (Bun uses ICU's root/English order) through icu_collator, so
//! sorted names and filter values come out in the same order as the TypeScript side.
use icu_collator::options::{CollatorOptions, Strength};
use icu_collator::preferences::CollationNumericOrdering;
use icu_collator::{Collator, CollatorBorrowed, CollatorPreferences};
use std::cmp::Ordering;
use std::sync::OnceLock;

fn make(numeric: bool, base: bool) -> CollatorBorrowed<'static> {
    let mut prefs = CollatorPreferences::default();
    if numeric {
        prefs.numeric_ordering = Some(CollationNumericOrdering::True);
    }
    let mut options = CollatorOptions::default();
    if base {
        options.strength = Some(Strength::Primary);
    }
    Collator::try_new(prefs, options).expect("built-in collation data")
}

/// `a.localeCompare(b)`.
pub fn locale_cmp(a: &str, b: &str) -> Ordering {
    static C: OnceLock<CollatorBorrowed<'static>> = OnceLock::new();
    C.get_or_init(|| make(false, false)).compare(a, b)
}

#[allow(dead_code)]
/// `a.localeCompare(b, undefined, { numeric: true })`, with `sensitivity: 'base'` when `base`.
pub fn natural_cmp(a: &str, b: &str, base: bool) -> Ordering {
    static N: OnceLock<CollatorBorrowed<'static>> = OnceLock::new();
    static B: OnceLock<CollatorBorrowed<'static>> = OnceLock::new();
    if base {
        B.get_or_init(|| make(true, true)).compare(a, b)
    } else {
        N.get_or_init(|| make(true, false)).compare(a, b)
    }
}

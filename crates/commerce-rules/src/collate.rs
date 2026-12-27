//! JavaScript `a.localeCompare(b)` with no locale: Bun (JavaScriptCore) compares with ICU's
//! root/English collation, tertiary strength. icu_collator's default is the same order.
use icu_collator::options::CollatorOptions;
use icu_collator::{Collator, CollatorBorrowed, CollatorPreferences};
use std::cmp::Ordering;
use std::sync::OnceLock;

/// `a.localeCompare(b)`.
pub fn locale_cmp(a: &str, b: &str) -> Ordering {
    static C: OnceLock<CollatorBorrowed<'static>> = OnceLock::new();
    C.get_or_init(|| Collator::try_new(CollatorPreferences::default(), CollatorOptions::default()).expect("built-in collation data"))
        .compare(a, b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use Ordering::*;

    /// Results of `a.localeCompare(b)` in Bun 1.4.4 (locale en-US), run on 25 Dec 2026.
    #[test]
    fn like_bun() {
        let cases = [
            ("a", "B", Less),
            ("B", "a", Greater),
            ("a", "A", Less),
            ("Mice", "mice", Greater),
            ("Zebra", "apple", Greater),
            ("e", "é", Less),
            ("é", "f", Less),
            ("item 10", "item 2", Less),
            ("Best sellers", "Best-sellers", Less),
            ("_x", "a", Less),
            ("", "a", Less),
            ("Pads", "Pads", Equal),
        ];
        for (a, b, want) in cases {
            assert_eq!(locale_cmp(a, b), want, "{a:?} vs {b:?}");
        }
    }
}

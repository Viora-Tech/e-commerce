//! Rules more than one Rust app needs, kept in one place so they cannot drift apart:
//!
//! - [`preorder`]: the cart's pre-order rules (campaign terms, `campaignApplies`,
//!   `resolvePreorderSettings` for `enabled`/`limit`, `lineAvailable`, `preorderUnitPrice`,
//!   `mixedCartVerdict`) and `buyState` (packages/core/src/cart/buyable.ts): can a shopper buy one
//!   unit now, from stock or as a pre-order. Used by storefront-rs (cart writes) and worker-rs
//!   (cart suggestions).
//! - [`collate`]: JavaScript `localeCompare` (ICU root order, as Bun runs it).
//!
//! Pure code only (plus turning a `preorder_campaign` row into terms); each app runs its own
//! queries in its own transactions.
pub mod collate;
pub mod preorder;

//! The domestic courier adapters, for the live rate calls inside the checkout delivery quote
//! (`gatherProviderAnswers` → `askProvider`: `checkServiceability`, `quoteOptions` /
//! `quoteRate`). Copied from api-rs (`src/procs/courier_*.rs`, the ports of
//! packages/shipping-*), which checks them against the TS adapters on a fake courier server;
//! only the registry part that reads api-rs's request context is left out (`base.rs`).
//!
//! Tests never reach a real courier: with `STOREFRONT_RS_COURIER_FAKE=http://127.0.0.1:<port>`
//! every courier request goes there instead (path and query kept, the intended host in
//! `x-courier-host`), answered by api-rs/tools/courier_fake.ts.
#![allow(dead_code)]

pub mod base;
pub mod js;

pub mod bluedart;
pub mod delhivery;
pub mod dtdc;
pub mod ekart;
pub mod fake;
pub mod rapidshyp;
pub mod shadowfax;
pub mod shiprocket;
pub mod shipway;
pub mod xpressbees;

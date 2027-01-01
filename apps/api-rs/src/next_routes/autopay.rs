//! `POST /api/billing/autopay-webhook` (`apps/admin/src/app/api/billing/autopay-webhook/route.ts`):
//! Razorpay's UPI AutoPay events for plan subscriptions (Settings → Plan & billing). Off until
//! `autopay` is listed in `API_RS_ROUTES`; the work is `procs/billing2/autopay_hook.rs`.
use super::{enabled, off};
use crate::AppState;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::Response;
use std::sync::Arc;

/// Razorpay's events are a few kilobytes; a bigger body is handed back (Next reads any size).
const MAX_BODY: usize = 1024 * 1024;

pub async fn post(State(st): State<Arc<AppState>>, headers: HeaderMap, body: Bytes) -> Response {
    if !enabled("autopay") {
        return off("autopay");
    }
    if body.len() > MAX_BODY {
        return crate::rpc::fallback("AutoPay webhook body over 1 MiB");
    }
    crate::procs::billing2::autopay_hook::serve(&st, &headers, &body).await
}

//! Guards and dispatch for the email wave (26 Dec): Settings → Notifications previews
//! (`email_preview.rs`) and `staff.resendInvitation` (`email_invites.rs`). Each guard copies the
//! TS procedure's `can(...)`.
use super::{email_invites, email_preview, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}
const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("notifications.preview", read("settings.read")),
    ("notifications.previewBranding", read("settings.read")),
    ("staff.resendInvitation", write("staff.invite")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "notifications.preview" => email_preview::notifications_preview(ctx, i).await,
        "notifications.previewBranding" => email_preview::notifications_preview_branding(ctx, i).await,
        "staff.resendInvitation" => {
            let r = email_invites::staff_resend_invitation(ctx, &i).await;
            if let Ok(v) = &r {
                super::writes::record_change(ctx, "staff.resendInvitation", &i, v).await;
            }
            r
        }
        _ => return None,
    })
}

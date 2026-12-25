//! Guards and dispatch for the ported writes (group A: settings, content, SEO), chained after
//! kit_routes_b. Each guard copies the TS procedure's `can(...)`; `write: true` turns on the
//! approval check (a role that ticks "Needs approval" hands the call back so TS queues it).
use super::{kit_writes_a as w, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}
/// `storeProcedure` (any member), a change.
const ANY_MEMBER_WRITE: Spec = Spec { required: None, any: &[], write: true };

pub const ROUTES: &[(&str, Spec)] = &[
    ("blog.createBlog", write("content.write")),
    ("blog.updateBlog", write("content.write")),
    ("blog.create", write("content.write")),
    ("blog.update", write("content.write")),
    ("blog.publish", write("content.write")),
    ("blog.unpublish", write("content.write")),
    ("pages.create", write("online_store.write")),
    ("pages.update", write("online_store.write")),
    ("redirects.save", write("online_store.write")),
    ("redirects.dismissBrokenLinks", write("online_store.write")),
    ("navigation.updateSettings", write("online_store.write")),
    ("policies.save", write("settings.manage")),
    ("policies.saveSettings", write("settings.manage")),
    ("notifications.setMessage", write("settings.manage")),
    ("store.updatePreorder", write("settings.manage")),
    ("store.updatePreorderNote", write("settings.manage")),
    ("appearance.setMine", ANY_MEMBER_WRITE),
    ("appearance.setStoreDefault", ANY_MEMBER_WRITE),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "blog.createBlog" => w::blog_create_blog(ctx, i).await,
        "blog.updateBlog" => w::blog_update_blog(ctx, i).await,
        "blog.create" => w::blog_create(ctx, i).await,
        "blog.update" => w::blog_update(ctx, i).await,
        "blog.publish" => w::blog_set_published(ctx, i, true).await,
        "blog.unpublish" => w::blog_set_published(ctx, i, false).await,
        "pages.create" => w::pages_create(ctx, i).await,
        "pages.update" => w::pages_update(ctx, i).await,
        "redirects.save" => w::redirects_save(ctx, i).await,
        "redirects.dismissBrokenLinks" => w::redirects_dismiss(ctx, i).await,
        "navigation.updateSettings" => w::navigation_settings(ctx, i).await,
        "policies.save" => w::policies_save(ctx, i).await,
        "policies.saveSettings" => w::policies_settings(ctx, i).await,
        "notifications.setMessage" => w::notifications_set_message(ctx, i).await,
        "store.updatePreorder" => w::store_preorder(ctx, i).await,
        "store.updatePreorderNote" => w::store_preorder_note(ctx, i).await,
        "appearance.setMine" => w::appearance_set_mine(ctx, i).await,
        "appearance.setStoreDefault" => w::appearance_set_store_default(ctx, i).await,
        _ => return None,
    })
}

//! The procedures ported with the kit (bulk rounds): their guards and dispatch, kept apart from
//! the hand-written list in mod.rs. Each area's procedures sit together.
use super::{content, In, Out, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), write: false }
}

pub const ROUTES: &[(&str, Spec)] = &[
    // Online Store › Blog posts
    ("blog.blogs", read("content.read")),
    ("blog.counts", read("content.read")),
    ("blog.defaults", read("content.read")),
    ("blog.tags", read("content.read")),
    ("blog.authors", read("content.read")),
    ("blog.get", read("content.read")),
    ("blog.list", read("content.read")),
    // Online Store › Pages, Menus, URL redirects
    ("pages.list", read("online_store.read")),
    ("pages.get", read("online_store.read")),
    ("navigation.list", read("online_store.read")),
    ("navigation.get", read("online_store.read")),
    ("navigation.settings", read("online_store.read")),
    ("redirects.list", read("online_store.read")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, input: serde_json::Value) -> Option<R<V>> {
    let i = In::new(input);
    Some(match path {
        "blog.blogs" => content::blogs(ctx, i).await,
        "blog.counts" => content::counts(ctx, i).await,
        "blog.defaults" => content::defaults(ctx, i).await,
        "blog.tags" => content::tags(ctx, i).await,
        "blog.authors" => content::authors(ctx, i).await,
        "blog.get" => content::get(ctx, i).await,
        "blog.list" => content::list(ctx, i).await,
        "pages.list" => content::pages_list(ctx, i).await,
        "pages.get" => content::pages_get(ctx, i).await,
        "navigation.list" => content::menus(ctx, i).await,
        "navigation.get" => content::menu(ctx, i).await,
        "navigation.settings" => content::nav_settings(ctx, i).await,
        "redirects.list" => content::redirects(ctx, i).await,
        _ => return None,
    })
}

#[allow(dead_code)]
fn _unused(_: Out) {}

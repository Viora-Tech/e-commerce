//! The procedures ported with the kit (bulk rounds): their guards and dispatch, kept apart from
//! the hand-written list in mod.rs. Each area's procedures sit together.
use super::{content, kit_batch2 as b2, In, Out, Spec, R};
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
    // Activity log, themes, returns, shipping zones, contracts
    ("activityLog.list", read("activity.read")),
    ("activityLog.listPeople", read("activity.read")),
    ("themes.templates.list", read("online_store.read")),
    ("themes.code.counts", read("online_store.read")),
    ("themes.logo", read("online_store.read")),
    ("returns.counts", read("orders.read")),
    ("shipping.zones.list", read("settings.read")),
    ("shipping.zones.get", read("settings.read")),
    ("companyContracts.settings", read("customers.read")),
    ("metaobjects.definitions", read("content.read")),
    ("metaobjects.entry", read("content.read")),
    ("marketing.emailTemplates.list", read("marketing.read")),
    ("marketing.emailTemplates.get", read("marketing.read")),
    ("giftCards.settings", read("products.read")),
    ("companies.list", read("customers.read")),
    ("rollouts.listThemes", read("rollouts.read")),
    ("rollouts.listMarkets", read("rollouts.read")),
    ("rollouts.listCatalogs", read("rollouts.read")),
    ("rollouts.listDiscounts", read("rollouts.read")),
    ("automations.history", read("automations.read")),
    ("reviews.products", read("products.read")),
    ("giftCards.products", read("products.read")),
    ("inbox.assignees", read("inbox.read")),
    ("inbox.quickReplies.list", read("inbox.read")),
    ("inbox.blocks.list", read("inbox.read")),
    ("ai.bulkJobs", read("products.write")),
    ("themes.templates.assignments", read("online_store.read")),
    ("customerPrivacy.requests", read("customers.read")),
    ("customerPrivacy.audit", read("customers.read")),
    ("reviews.list", read("products.read")),
    ("reviews.questions.list", read("products.read")),
    ("inbox.counts", read("inbox.read")),
    ("shopifyImport.issues", read("apps.manage")),
    ("forms.submissions.list", read("customers.read")),
    ("search.synonyms.get", read("online_store.read")),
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
        "activityLog.list" => b2::activity_list(ctx, i).await,
        "activityLog.listPeople" => b2::activity_people(ctx, i).await,
        "themes.templates.list" => b2::theme_templates(ctx, i).await,
        "themes.code.counts" => b2::theme_draft_counts(ctx, i).await,
        "themes.logo" => b2::theme_logo(ctx, i).await,
        "returns.counts" => b2::return_counts(ctx, i).await,
        "shipping.zones.list" => b2::zones(ctx, i).await,
        "shipping.zones.get" => b2::zone(ctx, i).await,
        "companyContracts.settings" => b2::contracts_settings(ctx, i).await,
        "metaobjects.definitions" => b2::metaobject_definitions(ctx, i).await,
        "metaobjects.entry" => b2::metaobject_entry(ctx, i).await,
        "marketing.emailTemplates.list" => b2::email_templates(ctx, i).await,
        "marketing.emailTemplates.get" => b2::email_template(ctx, i).await,
        "giftCards.settings" => b2::gift_card_settings(ctx, i).await,
        "companies.list" => b2::companies(ctx, i).await,
        "rollouts.listThemes" => b2::rollout_themes(ctx, i).await,
        "rollouts.listMarkets" => b2::rollout_markets(ctx, i).await,
        "rollouts.listCatalogs" => b2::rollout_catalogs(ctx, i).await,
        "rollouts.listDiscounts" => b2::rollout_discounts(ctx, i).await,
        "automations.history" => b2::automation_history(ctx, i).await,
        "reviews.products" => b2::reviewed_products(ctx, i).await,
        "giftCards.products" => b2::gift_card_products(ctx, i).await,
        "inbox.assignees" => b2::inbox_assignees(ctx, i).await,
        "inbox.quickReplies.list" => b2::inbox_quick_replies(ctx, i).await,
        "inbox.blocks.list" => b2::inbox_blocks(ctx, i).await,
        "ai.bulkJobs" => b2::ai_bulk_jobs(ctx, i).await,
        "themes.templates.assignments" => b2::template_assignments(ctx, i).await,
        "customerPrivacy.requests" => b2::privacy_requests(ctx, i).await,
        "customerPrivacy.audit" => b2::privacy_audit(ctx, i).await,
        "reviews.list" => b2::reviews_list(ctx, i).await,
        "reviews.questions.list" => b2::review_questions(ctx, i).await,
        "inbox.counts" => b2::inbox_counts(ctx, i).await,
        "shopifyImport.issues" => b2::import_issues(ctx, i).await,
        "forms.submissions.list" => b2::form_submissions(ctx, i).await,
        "search.synonyms.get" => b2::search_synonyms(ctx, i).await,
        _ => return None,
    })
}

#[allow(dead_code)]
fn _unused(_: Out) {}

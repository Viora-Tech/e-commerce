//! The ported procedures: which ones, their guard, and how a row becomes the value TS returns.
mod customers;
mod analytics;
mod dashboard;
mod edits;
mod home;
mod home_analytics;
mod input;
mod inventory;
mod orders;
mod order_where;
mod product_list;
mod products;
mod scrub;
mod shipping_registry;
mod tables;
mod orders_get;
mod shipping_settings;
mod payment_settings;
mod shell;
mod drafts;
mod profit;
mod customer_reads;
mod collections;
mod discounts;
mod shipments;
mod reports;
mod analytics_overview;
mod segments;
mod report_builders;
mod part_shipping;
mod report_profit;
mod zodish;
pub(crate) mod writes;
mod collection_sync;
mod handle_change;
mod product_reads;
mod store_reads;
mod heavy;
mod misc_reads;
mod targets;
mod settings_reads;
mod shipment_reads;
mod store_prefs;
mod ready_to_ship;
mod merge_preview;
mod kit;
pub mod kit_routes;
mod content;
mod kit_batch2;
mod kit_batch3;
mod kit_batch_b;
pub mod kit_routes_b;
mod kit_batch4;
mod kit_batch5;
mod kit_batch6;
mod kit_batch7;
mod kit_batch8;
mod kit_batch9;
mod kit_batch10;
mod kit_batch11;
mod kit_batch12;
mod kit_batch13;
mod kit_batch14;
mod kit_batch15;
mod growthbook;
mod outside;
mod umami;
mod search_console;
mod meili;
mod chatwoot;
mod pay_core;
mod pay_setup;
mod pay_test;
mod pay_oauth;
mod emi_snapmint;
mod pay_net;
mod pay_rzp;
mod pay_view;
mod emi_try;
mod ses_check;
mod sender_email;
mod umami_report;
mod notify_search;
mod gst_document;
mod gst_returns;
mod landed_cost;
mod analytics_query;
pub mod zparse;
mod invoice_load;
pub(crate) mod store_plan_row;
mod kit_writes_a;
mod kit_writes_b;
mod kit_writes_c;
mod kit_writes_d;
mod kit_writes_e;
mod kit_writes_f;
mod kit_writes_g;
mod kit_writes_h;
mod kit_writes_i;
mod kit_writes_j;
mod kit_writes_k;
mod kit_writes_money;
mod kit_writes_money2;
mod kit_writes_money3;
mod fin_gst1;
mod fin_gst2;
mod fin_gst2b;
mod fin_purchase;
mod fin_codrto;
mod fin_companies;
mod kit_writes_content1;
mod kit_writes_content2;
mod kit_writes_content3;
mod kit_writes_content4;
mod kit_writes_content5;
mod kit_writes_content6;
mod liquid_check;
mod embed_clean;
mod kit_writes_liquid;
mod kit_writes_content7;
mod kit_writes_content8;
mod bull_writer;
mod kit_writes_content9;
mod kit_writes_content10;
mod kit_writes_content11;
mod kit_writes_marketing2;
mod storage;
pub use bull_writer::{flush_after_commit, run_with_after_commit};
mod kit_writes_orders1;
mod kit_writes_orders2;
mod kit_writes_orders3;
mod kit_writes_orders4;
mod kit_writes_orders5;
mod kit_writes_orders6;
mod kit_writes_orders7;
mod kit_writes_orders8;
mod courier_core;
mod courier_js;
mod courier_shipfrom;
mod courier_flows3;
mod courier_booking;
mod courier_book;
mod courier_serials;
mod courier_abroad;
#[cfg(test)]
mod courier_abroad_fixtures;
mod courier_bulk;
#[cfg(test)]
mod courier_bulk_fixtures;
#[cfg(test)]
mod courier_book_fixtures;
#[cfg(test)]
mod courier_parcels_fixtures;
mod courier_quotes;
pub mod after_rollback;
pub mod sent_out;
mod courier_fake;
mod courier_delhivery;
mod courier_shiprocket;
mod courier_rapidshyp;
mod courier_shipway;
mod courier_bluedart;
mod courier_dtdc;
mod courier_indiapost;
mod courier_xpressbees;
mod courier_ekart;
mod courier_shadowfax;
mod courier_dhl;
mod courier_fedex;
mod courier_shipglobal;
mod courier_flows1;
mod courier_flows2;
mod order_recompute;
mod kit_writes_apps1;
mod kit_writes_apps2;
mod kit_writes_apps3;
mod kit_writes_apps4;
mod kit_writes_apps5;
mod kit_writes_apps6;
mod ai_client;
mod kit_writes_ai1;
mod kit_writes_apps7;
mod kit_writes_apps8;
mod kit_writes_apps9;
mod kit_writes_apps10;
mod kit_writes_upsell1;
mod kit_writes_aftercare1;
mod kit_writes_loyalty;
mod domains_rs;
mod kit_writes_shopify_import;
pub(crate) mod shopify_app_install;
// Ask AI (ai.assistant stream, read tools, proposals and approvals)
pub mod askai;
mod askai_kit;
mod askai_reads_a;
mod askai_reads_b;
mod askai_actions;
mod askai_actions_a;
mod askai_actions_b;
mod mo_values;
pub mod kit_routes_writes;
pub mod people_writes;
pub mod inbox_writes;
pub mod inbox_pub;
pub mod inbox_stream;
pub mod account_writes;
mod meta_graph;
mod meta_pixels;
mod meta_ads;
mod meta_channels;
mod meta_social;
pub mod kit_routes_wave_orders;
mod kit_writes_wave_o1;
mod kit_writes_wave_o2;
mod meta_ads_report;
mod meta_agentic;
mod kit_writes_wave_o3;
pub mod kit_writes_store;
pub mod kit_routes_store;
pub(crate) mod kit_writes_store2;
pub mod kit_routes_store2;
pub mod leftovers2;
pub mod leftovers3;
pub mod leftovers4;
pub mod leftovers5;
pub mod courier_bill;
pub mod leftovers6;
pub mod ship_settings;
pub mod leftovers7;
pub mod message_previews;
pub mod mail_actions;
pub mod mail_data;
pub mod mail_sends;
pub mod recap;
pub mod forms_rs;
pub mod aftercare_rs;
pub mod aftercare_rs2;
pub mod leftovers8;
pub mod leftovers9;
pub mod ship_quotes;
pub mod billing2;
pub mod whatsapp2;
pub mod agent_search;
pub mod inbox_ai;
pub mod seo_ai;
pub mod storage_verify;
pub mod purchase_upload;
pub mod platform_rs;
pub mod kit_routes_email;
pub mod kit_routes_money16;
mod kit_writes_money16;
mod kit_writes_money17;
mod kit_writes_money18;
mod sf_discounts;
mod sf_shim;
mod kit_writes_money19;
mod kit_writes_money20;
mod kit_writes_money21;
mod kit_writes_money22;
mod sf_zone;
mod email_preview;
mod email_invites;
mod files_out;
mod files_gst;
mod files_misc;
pub(crate) mod pdf_font;
mod pdf_draw;
mod pdf_linebreak;
mod pdf_docs;
mod pdf_po;
mod pdf_invoice;
pub mod kit_routes_files;
mod files4;
mod files5_gst;
mod files5_indiapost;
mod files5_manifest;
mod files5_pdfbounds;

use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use tokio_postgres::types::Type;
use tokio_postgres::Row;

pub use input::In;

/// A ported procedure's guard: `can(required)` (None: `storeProcedure`), or `canAny(any)` when
/// `any` is not empty (`required` is then its first entry), and whether it is a change
/// (approval ticks apply, an activity row is written).
#[derive(Clone, Copy)]
pub struct Spec {
    pub required: Option<&'static str>,
    pub any: &'static [&'static str],
    pub write: bool,
}

impl Spec {
    /// The permissions of which the member must hold one (none: any member).
    pub fn wanted(&self) -> Vec<&'static str> {
        if !self.any.is_empty() {
            self.any.to_vec()
        } else {
            self.required.into_iter().collect()
        }
    }
}

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}
const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}

/// Every procedure api-rs answers. Anything else falls back to TS.
pub const PORTED: &[(&str, Spec)] = &[
    ("orders.stats", read("orders.read")),
    ("orders.tabCounts", read("orders.read")),
    ("orders.tiles", read("orders.read")),
    ("orders.toShipCount", read("orders.read")),
    ("orders.couriers", read("orders.read")),
    ("orders.facets", read("orders.read")),
    ("orders.linePeek", read("orders.read")),
    ("orders.list", read("orders.read")),
    ("orders.listPage", read("orders.read")),
    ("orders.ids", read("orders.read")),
    ("orders.get", read("orders.read")),
    ("products.stats", read("products.read")),
    ("products.list", read("products.read")),
    ("products.facets", read("products.read")),
    ("products.get", read("products.read")),
    ("products.getPage", read("products.read")),
    ("inventory.locations", read("inventory.read")),
    ("analytics.live", read("analytics.read")),
    ("analytics.bigSaleDays", read("analytics.read")),
    ("inventory.stats", read("inventory.read")),
    ("inventory.facets", read("inventory.read")),
    ("inventory.list", read("inventory.read")),
    ("dashboard.tiles", Spec { required: None, any: &[], write: false }),
    ("dashboard.todos", read("analytics.read")),
    ("dashboard.summaryExtras", read("analytics.read")),
    ("dashboard.summary", read("analytics.read")),
    ("dashboard.charts", read("analytics.read")),
    ("dashboard.analytics", read("analytics.read")),
    ("customers.stats", read("customers.read")),
    ("customers.tags", read("customers.read")),
    ("customers.list", read("customers.read")),
    ("customers.get", read("customers.read")),
    ("store.shell", Spec { required: None, any: &[], write: false }),
    ("orders.neighbours", read("orders.read")),
    ("orders.draftTiles", read("drafts.read")),
    ("orders.listDrafts", read("drafts.read")),
    ("orders.listAbandoned", read("orders.read")),
    ("orders.getDraft", read("drafts.read")),
    ("orders.getAbandoned", read("orders.read")),
    ("orders.profit", read("analytics.read")),
    ("customers.sheet", read("customers.read")),
    ("customers.segment", read("customers.read")),
    ("customers.overview", read("customers.read")),
    ("collections.list", read("products.read")),
    ("collections.stats", read("products.read")),
    ("collections.get", read("products.read")),
    ("collections.products", read("products.read")),
    ("collections.searchProducts", read("products.read")),
    ("discounts.list", read("discounts.read")),
    ("discounts.stats", read("discounts.read")),
    ("discounts.get", read("discounts.read")),
    ("shipments.counts", read("orders.read")),
    ("shipments.list", read("orders.read")),
    ("shipments.get", read("orders.read")),
    ("analytics.reports", read("analytics.read")),
    ("analytics.savedReports", read("analytics.read")),
    ("analytics.getSavedReport", read("analytics.read")),
    ("analytics.overview", read("analytics.read")),
    ("analytics.report", read("analytics.read")),
    ("customers.segments", read("customers.read")),
    ("orders.abandonedStats", read("orders.read")),
    ("orders.addNote", write("orders.write")),
    ("orders.setTags", write("orders.write")),
    ("customers.update", write("customers.write")),
    ("products.update", write("products.write")),
    ("products.adjustments", read("inventory.read")),
    ("products.sales", read("orders.read")),
    ("products.searchVariants", read("products.read")),
    ("products.pick", read("products.read")),
    ("collections.forProduct", read("products.read")),
    ("inventory.history", read("inventory.read")),
    ("inventory.searchVariants", read("products.read")),
    ("inventory.findByCode", read("inventory.read")),
    ("store.origin", Spec { required: None, any: &[], write: false }),
    ("store.getGeneral", read("settings.read")),
    ("products.exportRows", read("products.read")),
    ("inventory.exportRows", read("inventory.read")),
    ("orders.sheet", read("orders.read")),
    ("orders.findEmailOwner", read("orders.read")),
    ("customers.lookupPincode", Spec { required: None, any: &[], write: false }),
    ("dashboard.cards", read("analytics.read")),
    ("analytics.targets.list", read("analytics.read")),
    ("store.getPayments", read("settings.read")),
    ("store.getShipping", read("settings.read")),
    ("store.getNotifications", read("settings.read")),
    ("shipments.listPickups", read("orders.read")),
    ("shipments.listManifests", read("orders.read")),
    ("shipments.listNdr", read("orders.read")),
    ("shipments.resolveOrderNumbers", read("orders.read")),
    ("customers.export", read("customers.read")),
    ("collections.preview", read("products.read")),
    ("customers.previewSegment", read("customers.read")),
    ("customers.previewMerge", read("customers.read")),
    ("store.setupChecklist", read("settings.read")),
    ("store.getPreorder", read("settings.read")),
    ("store.getPreferences", read("online_store.read")),
    ("shipments.readyToShip", read("orders.read")),
];

pub fn spec(path: &str) -> Option<Spec> {
    PORTED.iter().chain(kit_routes::ROUTES).chain(kit_routes_b::ROUTES).chain(kit_routes_writes::ROUTES).chain(kit_routes_wave_orders::ROUTES).chain(people_writes::ROUTES).chain(inbox_writes::ROUTES).chain(account_writes::ROUTES).chain(kit_routes_store::ROUTES).chain(kit_routes_store2::ROUTES).chain(kit_routes_email::ROUTES).chain(kit_routes_money16::ROUTES).chain(kit_routes_files::ROUTES).chain(leftovers2::ROUTES).chain(leftovers3::ROUTES).chain(leftovers4::ROUTES).chain(leftovers5::ROUTES).chain(courier_bill::ROUTES).chain(leftovers6::ROUTES).chain(ship_settings::ROUTES).chain(leftovers7::ROUTES).chain(message_previews::ROUTES).chain(recap::ROUTES).chain(forms_rs::ROUTES).chain(aftercare_rs::ROUTES).chain(aftercare_rs2::ROUTES).chain(leftovers8::ROUTES).chain(ship_quotes::ROUTES).chain(leftovers9::ROUTES).chain(mail_actions::ROUTES).chain(mail_sends::ROUTES).chain(whatsapp2::ROUTES).chain(agent_search::ROUTES).chain(inbox_ai::ROUTES).chain(seo_ai::ROUTES).chain(storage_verify::ROUTES).chain(purchase_upload::ROUTES).find(|(p, _)| *p == path).map(|(_, s)| *s)
}

pub async fn call(ctx: &Ctx<'_>, path: &str, input: serde_json::Value) -> Out {
    let r = match path {
        "orders.stats" => orders::stats(ctx).await,
        "orders.tabCounts" => orders::tab_counts(ctx).await,
        "orders.tiles" => orders::tiles(ctx).await,
        "orders.toShipCount" => orders::to_ship_count(ctx).await,
        "orders.couriers" => orders::couriers(ctx).await,
        "orders.facets" => orders::facets(ctx).await,
        "orders.linePeek" => orders::line_peek(ctx, In::new(input)).await,
        "orders.list" => orders::list(ctx, In::new(input)).await,
        "orders.listPage" => orders::list_page(ctx, In::new(input)).await,
        "orders.ids" => orders::ids(ctx, In::new(input)).await,
        "orders.get" => orders_get::get(ctx, In::new(input)).await,
        "products.stats" => products::stats(ctx).await,
        "products.list" => product_list::list(ctx, In::new(input)).await,
        "products.facets" => products::facets(ctx).await,
        "products.get" => products::get(ctx, In::new(input)).await,
        "products.getPage" => products::get_page(ctx, In::new(input)).await,
        "inventory.locations" => inventory::locations(ctx).await,
        "analytics.live" => analytics::live(ctx).await,
        "analytics.bigSaleDays" => analytics::big_sale_days(ctx).await,
        "inventory.stats" => inventory::stats(ctx, In::new(input)).await,
        "inventory.facets" => inventory::facets(ctx).await,
        "inventory.list" => inventory::list(ctx, In::new(input)).await,
        "dashboard.tiles" => home::tiles(ctx).await,
        "dashboard.todos" => home::todos(ctx).await,
        "dashboard.summaryExtras" => home::summary_extras(ctx).await,
        "dashboard.summary" => dashboard::summary(ctx, In::new(input)).await,
        "dashboard.charts" => dashboard::charts(ctx, In::new(input)).await,
        "dashboard.analytics" => home_analytics::analytics(ctx, In::new(input)).await,
        "customers.stats" => customers::stats(ctx).await,
        "customers.tags" => customers::tags(ctx).await,
        "customers.list" => customers::list(ctx, In::new(input)).await,
        "customers.get" => customers::get(ctx, In::new(input)).await,
        "store.shell" => shell::shell(ctx, In::new(input)).await,
        "orders.neighbours" => drafts::neighbours(ctx, In::new(input)).await,
        "orders.draftTiles" => drafts::draft_tiles(ctx).await,
        "orders.listDrafts" => drafts::list_drafts(ctx, In::new(input)).await,
        "orders.listAbandoned" => drafts::list_abandoned(ctx, In::new(input)).await,
        "orders.getDraft" => drafts::get_draft(ctx, In::new(input)).await,
        "orders.getAbandoned" => drafts::get_abandoned(ctx, In::new(input)).await,
        "orders.profit" => profit::profit(ctx, In::new(input)).await,
        "customers.sheet" => customer_reads::sheet(ctx, In::new(input)).await,
        "customers.segment" => customer_reads::segment(ctx, In::new(input)).await,
        "customers.overview" => customer_reads::overview(ctx).await,
        "collections.list" => collections::list(ctx).await,
        "collections.stats" => collections::stats(ctx).await,
        "collections.get" => collections::get(ctx, In::new(input)).await,
        "collections.products" => collections::products(ctx, In::new(input)).await,
        "collections.searchProducts" => collections::search_products(ctx, In::new(input)).await,
        "discounts.list" => discounts::list(ctx, In::new(input)).await,
        "discounts.stats" => discounts::stats(ctx).await,
        "discounts.get" => discounts::get(ctx, In::new(input)).await,
        "shipments.counts" => shipments::counts(ctx, In::new(input)).await,
        "shipments.list" => shipments::list(ctx, In::new(input)).await,
        "shipments.get" => shipments::get(ctx, In::new(input)).await,
        "analytics.reports" => reports::reports(),
        "analytics.savedReports" => reports::saved(ctx).await,
        "analytics.getSavedReport" => reports::get_saved(ctx, In::new(input)).await,
        "analytics.overview" => analytics_overview::overview(ctx, In::new(input)).await,
        "analytics.report" => reports::report(ctx, In::new(input)).await,
        "customers.segments" => segments::segments(ctx).await,
        "orders.abandonedStats" => drafts::abandoned_stats(ctx, In::new(input)).await,
        "orders.addNote" => writes::add_order_note(ctx, In::new(input)).await,
        "orders.setTags" => writes::set_order_tags(ctx, In::new(input)).await,
        "customers.update" => edits::update_customer(ctx, In::new(input)).await,
        "products.update" => edits::update_product(ctx, In::new(input)).await,
        "products.adjustments" => product_reads::adjustments(ctx, In::new(input)).await,
        "products.sales" => product_reads::sales(ctx, In::new(input)).await,
        "products.searchVariants" => product_reads::search_variants(ctx, In::new(input)).await,
        "products.pick" => product_reads::pick(ctx, In::new(input)).await,
        "collections.forProduct" => product_reads::collections_for_product(ctx, In::new(input)).await,
        "inventory.history" => product_reads::history(ctx, In::new(input)).await,
        "inventory.searchVariants" => product_reads::inventory_search(ctx, In::new(input)).await,
        "inventory.findByCode" => product_reads::find_by_code(ctx, In::new(input)).await,
        "store.origin" => store_reads::origin(ctx, In::new(input)).await,
        "store.getGeneral" => store_reads::general(ctx, In::new(input)).await,
        "products.exportRows" => product_list::export_rows(ctx, In::new(input)).await,
        "inventory.exportRows" => inventory::export_rows(ctx, In::new(input)).await,
        "orders.sheet" => misc_reads::order_sheet(ctx, In::new(input)).await,
        "orders.findEmailOwner" => misc_reads::find_email_owner(ctx, In::new(input)).await,
        "customers.lookupPincode" => misc_reads::lookup_pincode(ctx, In::new(input)).await,
        "dashboard.cards" => misc_reads::home_cards(ctx, In::new(input)).await,
        "analytics.targets.list" => targets::list(ctx, In::new(input)).await,
        "store.getPayments" => settings_reads::payments(ctx, In::new(input)).await,
        "store.getShipping" => settings_reads::shipping(ctx, In::new(input)).await,
        "store.getNotifications" => settings_reads::notifications(ctx, In::new(input)).await,
        "shipments.listPickups" => shipment_reads::pickups(ctx, In::new(input)).await,
        "shipments.listManifests" => shipment_reads::manifests(ctx, In::new(input)).await,
        "shipments.listNdr" => shipment_reads::ndr(ctx, In::new(input)).await,
        "shipments.resolveOrderNumbers" => shipment_reads::resolve_order_numbers(ctx, In::new(input)).await,
        "customers.export" => customers::export(ctx, In::new(input)).await,
        "collections.preview" => collection_sync::preview(ctx, In::new(input)).await,
        "customers.previewSegment" => segments::preview(ctx, In::new(input)).await,
        "customers.previewMerge" => merge_preview::preview(ctx, In::new(input)).await,
        "store.setupChecklist" => store_reads::setup_checklist(ctx, In::new(input)).await,
        "store.getPreorder" => store_prefs::get_preorder(ctx, In::new(input)).await,
        "store.getPreferences" => store_prefs::get_preferences(ctx, In::new(input)).await,
        "shipments.readyToShip" => ready_to_ship::list(ctx, In::new(input)).await,
        _ if kit_routes_wave_orders::ROUTES.iter().any(|(p, _)| *p == path) => match kit_routes_wave_orders::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if people_writes::ROUTES.iter().any(|(p, _)| *p == path) => match people_writes::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if kit_routes_email::ROUTES.iter().any(|(p, _)| *p == path) => match kit_routes_email::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if kit_routes_money16::ROUTES.iter().any(|(p, _)| *p == path) => match kit_routes_money16::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if inbox_writes::ROUTES.iter().any(|(p, _)| *p == path) => match inbox_writes::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if account_writes::ROUTES.iter().any(|(p, _)| *p == path) => match account_writes::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if kit_routes_store::ROUTES.iter().any(|(p, _)| *p == path) => match kit_routes_store::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if kit_routes_files::ROUTES.iter().any(|(p, _)| *p == path) => match kit_routes_files::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if kit_routes_store2::ROUTES.iter().any(|(p, _)| *p == path) => match kit_routes_store2::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if leftovers2::ROUTES.iter().any(|(p, _)| *p == path) => match leftovers2::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if leftovers3::ROUTES.iter().any(|(p, _)| *p == path) => match leftovers3::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if leftovers4::ROUTES.iter().any(|(p, _)| *p == path) => match leftovers4::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if leftovers5::ROUTES.iter().any(|(p, _)| *p == path) => match leftovers5::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if courier_bill::ROUTES.iter().any(|(p, _)| *p == path) => match courier_bill::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if leftovers6::ROUTES.iter().any(|(p, _)| *p == path) => match leftovers6::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if ship_settings::ROUTES.iter().any(|(p, _)| *p == path) => match ship_settings::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if leftovers7::ROUTES.iter().any(|(p, _)| *p == path) => match leftovers7::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if mail_sends::ROUTES.iter().any(|(p, _)| *p == path) => match mail_sends::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if mail_actions::ROUTES.iter().any(|(p, _)| *p == path) => match mail_actions::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if message_previews::ROUTES.iter().any(|(p, _)| *p == path) => match message_previews::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if recap::ROUTES.iter().any(|(p, _)| *p == path) => match recap::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if forms_rs::ROUTES.iter().any(|(p, _)| *p == path) => match forms_rs::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if aftercare_rs::ROUTES.iter().any(|(p, _)| *p == path) => match aftercare_rs::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if aftercare_rs2::ROUTES.iter().any(|(p, _)| *p == path) => match aftercare_rs2::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if leftovers8::ROUTES.iter().any(|(p, _)| *p == path) => match leftovers8::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if leftovers9::ROUTES.iter().any(|(p, _)| *p == path) => match leftovers9::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if ship_quotes::ROUTES.iter().any(|(p, _)| *p == path) => match ship_quotes::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if whatsapp2::ROUTES.iter().any(|(p, _)| *p == path) => match whatsapp2::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if agent_search::ROUTES.iter().any(|(p, _)| *p == path) => match agent_search::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if inbox_ai::ROUTES.iter().any(|(p, _)| *p == path) => match inbox_ai::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if seo_ai::ROUTES.iter().any(|(p, _)| *p == path) => match seo_ai::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if storage_verify::ROUTES.iter().any(|(p, _)| *p == path) => match storage_verify::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if purchase_upload::ROUTES.iter().any(|(p, _)| *p == path) => match purchase_upload::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ if kit_routes_writes::ROUTES.iter().any(|(p, _)| *p == path) => match kit_routes_writes::call(ctx, path, In::new(input)).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
        _ => match kit_routes::call(ctx, path, input).await {
            Some(r) => r,
            None => return Out::Fallback("not ported".into()),
        },
    };
    match r {
        Ok(v) => Out::Ok(v),
        Err(e) => e,
    }
}

/// A procedure body's error: a deliberate RPC error, a fallback, or a database failure (500,
/// like an unexpected exception in TS).
pub type R<T> = Result<T, Out>;

pub fn db_err(e: tokio_postgres::Error) -> Out {
    eprintln!("api-rs db error: {e:?}");
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

pub fn bad_input(why: &str) -> Out {
    Out::Fallback(format!("input: {why}"))
}

/// A cell as postgres-js + Drizzle would hand it over for a schema column: integers as numbers
/// (Drizzle `bigint({ mode: 'number' })` too), numeric as a string, timestamps as `Date`,
/// json as parsed JSON, text arrays as arrays. Raw `sql<>` columns differ (Drizzle does not map
/// them): use [`raw_cell`] there.
pub fn cell(row: &Row, i: usize) -> V {
    let t = row.columns()[i].type_().clone();
    macro_rules! opt {
        ($ty:ty, $f:expr) => {
            match row.get::<_, Option<$ty>>(i) {
                Some(x) => $f(x),
                None => V::Null,
            }
        };
    }
    match t {
        Type::BOOL => opt!(bool, V::Bool),
        Type::INT2 => opt!(i16, |x: i16| V::I(x as i64)),
        Type::INT4 => opt!(i32, |x: i32| V::I(x as i64)),
        Type::INT8 => opt!(i64, V::I),
        Type::FLOAT4 => opt!(f32, |x: f32| V::F(x as f64)),
        Type::FLOAT8 => opt!(f64, V::F),
        Type::TEXT | Type::VARCHAR | Type::NAME | Type::BPCHAR => opt!(String, V::S),
        Type::UUID => opt!(uuid::Uuid, |x: uuid::Uuid| V::S(x.to_string())),
        Type::TIMESTAMPTZ => opt!(DateTime<Utc>, V::Date),
        Type::JSON | Type::JSONB => opt!(serde_json::Value, V::J),
        Type::TEXT_ARRAY | Type::VARCHAR_ARRAY => {
            opt!(Vec<Option<String>>, |x: Vec<Option<String>>| V::A(
                x.into_iter().map(V::from).collect()
            ))
        }
        Type::UUID_ARRAY => opt!(Vec<uuid::Uuid>, |x: Vec<uuid::Uuid>| V::A(
            x.into_iter().map(|u| V::S(u.to_string())).collect()
        )),
        // smallint[] (social_automation.days): numbers, as postgres-js parses them.
        Type::INT2_ARRAY => opt!(Vec<Option<i16>>, |x: Vec<Option<i16>>| V::A(
            x.into_iter().map(|n| n.map_or(V::Null, |n| V::I(n as i64))).collect()
        )),
        Type::INT4_ARRAY => opt!(Vec<Option<i32>>, |x: Vec<Option<i32>>| V::A(
            x.into_iter().map(|n| n.map_or(V::Null, |n| V::I(n as i64))).collect()
        )),
        _ => V::S(format!("<unsupported type {t}>")),
    }
}

/// A raw `sql<>` cell as postgres-js returns it under Drizzle: int8 and numeric as strings
/// (postgres-js leaves them as text), timestamps as the text Postgres sent, the rest like
/// [`cell`].
#[allow(dead_code)]
pub fn raw_cell(row: &Row, i: usize) -> V {
    let t = row.columns()[i].type_().clone();
    match t {
        Type::INT8 => match row.get::<_, Option<i64>>(i) {
            Some(x) => V::S(x.to_string()),
            None => V::Null,
        },
        _ => cell(row, i),
    }
}

/// A Rust copy of `tx.select().from(table)` (generated in `tables.rs`).
pub struct Table {
    pub from: &'static str,
    pub cols: &'static [(&'static str, &'static str)],
}

impl Table {
    /// `select <every column> from <table>`, to which the caller adds its where/order.
    pub fn select(&self) -> String {
        let cols: Vec<&str> = self.cols.iter().map(|(_, e)| *e).collect();
        format!("select {} from {}", cols.join(", "), self.from)
    }
    /// The row as TS has it: keys in select() order.
    pub fn fields(&self, row: &Row) -> Vec<(String, V)> {
        self.cols.iter().enumerate().map(|(i, (k, _))| (k.to_string(), cell(row, i))).collect()
    }
    pub fn obj(&self, row: &Row) -> V {
        V::O(self.fields(row))
    }
}

/// JS `{ ...obj, k: v }`: an existing key keeps its place, a new one goes last.
pub fn put(fields: &mut Vec<(String, V)>, k: &str, v: impl Into<V>) {
    let v = v.into();
    match fields.iter_mut().find(|(x, _)| x == k) {
        Some(e) => e.1 = v,
        None => fields.push((k.to_string(), v)),
    }
}

/// A field of a row object built by [`Table::fields`].
pub fn field<'a>(fields: &'a [(String, V)], k: &str) -> &'a V {
    fields.iter().find(|(x, _)| x == k).map(|(_, v)| v).unwrap_or(&V::Null)
}

/// `query` through the connection's statement cache (docs/rust-api-rules.md rule 3).
pub async fn query_c(ctx: &Ctx<'_>, sql: &str, p: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> R<Vec<Row>> {
    let st = ctx.tx.prepare_cached(sql).await.map_err(db_err)?;
    ctx.tx.query(&st, p).await.map_err(db_err)
}
/// `query_one` through the statement cache.
pub async fn query_one_c(ctx: &Ctx<'_>, sql: &str, p: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> R<Row> {
    let st = ctx.tx.prepare_cached(sql).await.map_err(db_err)?;
    ctx.tx.query_one(&st, p).await.map_err(db_err)
}
/// `execute` through the statement cache.
pub async fn exec_c(ctx: &Ctx<'_>, sql: &str, p: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> R<u64> {
    let st = ctx.tx.prepare_cached(sql).await.map_err(db_err)?;
    ctx.tx.execute(&st, p).await.map_err(db_err)
}
/// `query_opt` through the statement cache.
pub async fn query_opt_c(ctx: &Ctx<'_>, sql: &str, p: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> R<Option<Row>> {
    let st = ctx.tx.prepare_cached(sql).await.map_err(db_err)?;
    ctx.tx.query_opt(&st, p).await.map_err(db_err)
}

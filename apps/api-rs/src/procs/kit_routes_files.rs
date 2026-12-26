//! Guards and dispatch for the file downloads outside the GST app (files_misc.rs, unswept). The
//! GST app's downloads keep their routes in kit_routes_writes.rs and call files_gst.rs. Both are
//! reads in the action catalogue (`themes.download` in READ_PATHS, `downloadExport` a read name):
//! never held for approval, no activity row.
use super::{files_misc, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}

pub const ROUTES: &[(&str, Spec)] = &[("themes.download", read("online_store.read")), ("storeData.downloadExport", read("settings.manage")), ("purchaseOrders.pdf", read("inventory.read")), ("serials.printStickers", Spec { required: Some("inventory.write"), any: &[], write: true }), ("shipments.labelSheet", read("orders.read")), ("shipments.indiaPostLabel", read("orders.read")), ("shipments.manifestSheet", Spec { required: Some("orders.fulfil"), any: &[], write: true })];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "themes.download" => files_misc::theme_download(ctx, i).await,
        "storeData.downloadExport" => files_misc::download_export(ctx, i).await,
        "purchaseOrders.pdf" => super::pdf_po::purchase_order_pdf(ctx, i).await,
        "serials.printStickers" => super::files4::print_stickers(ctx, i).await,
        "shipments.labelSheet" => super::files4::label_sheet(ctx, i).await,
        "shipments.indiaPostLabel" => super::files5_indiapost::india_post_label(ctx, i).await,
        "shipments.manifestSheet" => super::files5_manifest::manifest_sheet(ctx, i).await,
        _ => return None,
    })
}

//! Guards and dispatch for the ported writes (group A: settings, content, SEO; group B: content
//! types, theme odds and ends, email settings, menus, preferences, redirects CSV; group C: entry and extra field values,
//! collections, locations, stock edits, products bulk), chained after
//! kit_routes_b. Each guard copies the TS procedure's `can(...)`; `write: true` turns on the
//! approval check (a role that ticks "Needs approval" hands the call back so TS queues it).
use super::{kit_writes_a as w, kit_writes_b as b, kit_writes_c as c, mo_values as mv, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}
/// `canAny(METAFIELD_WRITE_PERMISSIONS, …)`; the record's own grant is checked in the handler.
const METAFIELD_WRITE: [&str; 6] = mv::METAFIELD_WRITE;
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
    // group B
    ("metaobjects.createEntry", write("content.write")),
    ("metaobjects.updateEntry", write("content.write")),
    ("metaobjects.setMetafields", Spec { required: None, any: &METAFIELD_WRITE, write: true }),
    ("collections.create", write("products.write")),
    ("collections.update", write("products.write")),
    ("collections.reorder", write("products.write")),
    ("collections.setForProduct", write("products.write")),
    ("inventory.createLocation", write("inventory.write")),
    ("inventory.updateLocation", write("inventory.write")),
    ("inventory.edit", write("inventory.write")),
    ("inventory.bulkEdit", write("inventory.write")),
    ("products.bulk", write("products.write")),
    ("metaobjects.createDefinition", write("content.manage_types")),
    ("metaobjects.fromPreset", write("content.manage_types")),
    ("metaobjects.updateDefinition", write("content.manage_types")),
    ("metaobjects.createMetafieldDefinition", write("content.manage_types")),
    ("metaobjects.updateMetafieldDefinition", write("content.manage_types")),
    ("metaobjects.reorderMetafieldDefinitions", write("content.manage_types")),
    ("themes.setPacks", write("settings.manage")),
    ("themes.customSections.rename", write("online_store.write")),
    ("themes.templates.rename", write("online_store.write")),
    ("themes.templates.discard", write("online_store.write")),
    ("themes.versions.putBack", write("online_store.write")),
    ("themes.code.discard", write("online_store.write")),
    ("notifications.resetDesign", write("settings.manage")),
    ("notifications.allowSuppressedEmail", write("settings.manage")),
    ("navigation.save", write("online_store.write")),
    ("store.updatePreferences", write("online_store.write")),
    ("redirects.importCsv", write("online_store.write")),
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
        "metaobjects.createEntry" => mv::mo_create_entry(ctx, i).await,
        "metaobjects.updateEntry" => mv::mo_update_entry(ctx, i).await,
        "metaobjects.setMetafields" => mv::mo_set_metafields(ctx, i).await,
        "collections.create" => c::collections_create(ctx, i).await,
        "collections.update" => c::collections_update(ctx, i).await,
        "collections.reorder" => c::collections_reorder(ctx, i).await,
        "collections.setForProduct" => c::collections_set_for_product(ctx, i).await,
        "inventory.createLocation" => c::inventory_create_location(ctx, i).await,
        "inventory.updateLocation" => c::inventory_update_location(ctx, i).await,
        "inventory.edit" => c::inventory_edit(ctx, i).await,
        "inventory.bulkEdit" => c::inventory_bulk_edit(ctx, i).await,
        "products.bulk" => c::products_bulk(ctx, i).await,
        "metaobjects.createDefinition" => b::mo_create_definition(ctx, i).await,
        "metaobjects.fromPreset" => b::mo_from_preset(ctx, i).await,
        "metaobjects.updateDefinition" => b::mo_update_definition(ctx, i).await,
        "metaobjects.createMetafieldDefinition" => b::mo_create_metafield_definition(ctx, i).await,
        "metaobjects.updateMetafieldDefinition" => b::mo_update_metafield_definition(ctx, i).await,
        "metaobjects.reorderMetafieldDefinitions" => b::mo_reorder(ctx, i).await,
        "themes.setPacks" => b::themes_set_packs(ctx, i).await,
        "themes.customSections.rename" => b::themes_section_rename(ctx, i).await,
        "themes.templates.rename" => b::themes_template_rename(ctx, i).await,
        "themes.templates.discard" => b::themes_templates_discard(ctx, i).await,
        "themes.versions.putBack" => b::themes_put_back(ctx, i).await,
        "themes.code.discard" => b::themes_code_discard(ctx, i).await,
        "notifications.resetDesign" => b::notifications_reset_design(ctx, i).await,
        "notifications.allowSuppressedEmail" => b::notifications_allow_email(ctx, i).await,
        "navigation.save" => b::navigation_save(ctx, i).await,
        "store.updatePreferences" => b::store_update_preferences(ctx, i).await,
        "redirects.importCsv" => b::redirects_import_csv(ctx, i).await,
        _ => return None,
    })
}

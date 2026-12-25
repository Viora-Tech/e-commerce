//! Next's collections list and the 404's `MainNotFound` on a plain page (own/pages.ts).
use super::super::main_product::html::{esc, icon};
use crate::pages::data::db::Tx;
use crate::AnyErr;
use uuid::Uuid;

pub struct Tile {
    pub handle: String,
    pub title: String,
    pub image_url: Option<String>,
    pub product_count: i64,
}

/// `listCollections`: active collections A to Z with their product counts.
pub async fn tiles(tx: &Tx<'_>) -> Result<Vec<Tile>, AnyErr> {
    let rows = tx
        .query(
            "select c.id, c.handle, c.title, m.url from collection c left join media m on m.id = c.image_media_id \
             where c.status = 'active' order by c.title asc limit 1000",
            &[],
        )
        .await?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let counts: std::collections::HashMap<Uuid, i64> = tx
        .query("select collection_id, count(*) from collection_product where collection_id = any($1) group by collection_id limit 1000", &[&ids])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    Ok(rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            Tile { handle: r.get(1), title: r.get(2), image_url: r.get(3), product_count: counts.get(&id).copied().unwrap_or(0) }
        })
        .collect())
}

/// `collectionsIndexHtml`.
pub fn collections_index_html(tiles: &[Tile]) -> String {
    let list = if tiles.is_empty() {
        "<p class=\"text-body\">No collections yet.</p>".to_string()
    } else {
        let items: String = tiles
            .iter()
            .map(|c| {
                let img = match c.image_url.as_deref().filter(|u| !u.is_empty()) {
                    Some(u) => format!("<img alt=\"\" loading=\"lazy\" width=\"480\" height=\"480\" decoding=\"async\" src=\"{}\"/>", esc(u)),
                    None => String::new(),
                };
                let count = format!("{} {}", c.product_count, if c.product_count == 1 { "product" } else { "products" });
                format!(
                    "<li><a href=\"{}\" class=\"collection-list__card\"><span class=\"collection-list__media\">{img}</span><span class=\"collection-list__info\"><span class=\"collection-list__text\"><span class=\"collection-list__title\">{}</span><span class=\"collection-list__count\">{}</span></span>{}</span></a></li>",
                    esc(&format!("/collections/{}", c.handle)),
                    esc(&c.title),
                    esc(&count),
                    icon("arrow-right", 16)
                )
            })
            .collect();
        format!("<ul class=\"collection-list__grid collection__index-grid\">{items}</ul>")
    };
    format!("<section class=\"section-collection page-width\"><header class=\"collection__header\"><h1 class=\"collection__title\">Collections</h1><p class=\"collection__description\">Browse the range by category.</p></header>{list}</section>")
}

/// `notFoundMainHtml`.
pub fn not_found_html() -> String {
    format!(
        "<section class=\"not-found page-width\"><p class=\"not-found__code\" aria-hidden=\"true\">404</p><div class=\"empty-state\"><p class=\"empty-state__title\"><span class=\"not-found__title\">Page not found</span></p><p class=\"empty-state__body\">The page you were looking for does not exist.</p><form action=\"/search\" method=\"get\" class=\"not-found__search\">{}<input type=\"search\" name=\"q\" placeholder=\"Search products…\" aria-label=\"Search products…\"/></form><a href=\"/collections/all\" class=\"btn btn--primary empty-state__action\">Continue shopping</a></div></section>",
        icon("search", 16)
    )
}

//! Next's collections list and the 404's `MainNotFound` on a plain page (own/pages.ts), and the
//! collections list as React draws it on a Blocks theme page (`collections/page.tsx`).
use super::super::main_product::html::{esc, icon};
use crate::liquid::filters::url::encode_uri_component;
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

/// The collections list on a Blocks theme: React's server HTML of `collections/page.tsx`
/// (`tools/page_parity/gen_blocks_collections.tsx`). The same tiles as the plain list, but the
/// pictures are `next/image`'s and `Link` writes the class before the address. None when a tile's
/// picture is a `data:` or `blob:` address: `next/image` preloads those in the head, so Next draws
/// the page.
pub fn blocks_collections_index_html(tiles: &[Tile]) -> Option<String> {
    let list = if tiles.is_empty() {
        "<p class=\"text-body\">No collections yet.</p>".to_string()
    } else {
        let mut items = String::new();
        for c in tiles {
            let img = match c.image_url.as_deref().filter(|u| !u.is_empty()) {
                Some(u) => next_image_480(u)?,
                None => String::new(),
            };
            let count = format!("{} {}", c.product_count, if c.product_count == 1 { "product" } else { "products" });
            items.push_str(&format!(
                "<li><a class=\"collection-list__card\" href=\"{}\"><span class=\"collection-list__media\">{img}</span><span class=\"collection-list__info\"><span class=\"collection-list__text\"><span class=\"collection-list__title\">{}</span><span class=\"collection-list__count\">{}</span></span>{}</span></a></li>",
                esc(&format!("/collections/{}", c.handle)),
                esc(&c.title),
                esc(&count),
                icon("arrow-right", 16)
            ));
        }
        format!("<ul class=\"collection-list__grid collection__index-grid\">{items}</ul>")
    };
    Some(format!("<section class=\"section-collection page-width\"><header class=\"collection__header\"><h1 class=\"collection__title\">Collections</h1><p class=\"collection__description\">Browse the range by category.</p></header>{list}</section>"))
}

/// `<Image src alt="" width={480} height={480} />` with Next's default image config (16.5,
/// production): the 640 and 1080 copies through `/_next/image` at quality 75; an `.svg` address
/// (its path, before `?`; `dangerouslyAllowSVG` is off) goes out as it is. None for `data:` and
/// `blob:` (unoptimized, eager, and a preload React hoists into the head).
fn next_image_480(src: &str) -> Option<String> {
    if src.starts_with("data:") || src.starts_with("blob:") {
        return None;
    }
    const HEAD: &str = "<img alt=\"\" loading=\"lazy\" width=\"480\" height=\"480\" decoding=\"async\" data-nimg=\"1\" style=\"color:transparent\"";
    if src.split('?').next().unwrap_or("").ends_with(".svg") {
        return Some(format!("{HEAD} src=\"{}\"/>", esc(src)));
    }
    let url = |w: u32| format!("/_next/image?url={}&w={w}&q=75", encode_uri_component(src));
    Some(format!("{HEAD} srcSet=\"{} 1x, {} 2x\" src=\"{}\"/>", esc(&url(640)), esc(&url(1080)), esc(&url(1080))))
}

/// `notFoundMainHtml`.
pub fn not_found_html() -> String {
    format!(
        "<section class=\"not-found page-width\"><p class=\"not-found__code\" aria-hidden=\"true\">404</p><div class=\"empty-state\"><p class=\"empty-state__title\"><span class=\"not-found__title\">Page not found</span></p><p class=\"empty-state__body\">The page you were looking for does not exist.</p><form action=\"/search\" method=\"get\" class=\"not-found__search\">{}<input type=\"search\" name=\"q\" placeholder=\"Search products…\" aria-label=\"Search products…\"/></form><a href=\"/collections/all\" class=\"btn btn--primary empty-state__action\">Continue shopping</a></div></section>",
        icon("search", 16)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// React's server HTML of `collections/page.tsx` (`gen_blocks_collections.tsx`).
    const CASES: &str = include_str!("testdata/blocks_collections_cases.json");

    #[test]
    fn blocks_collections_match_react() {
        let cases: Vec<serde_json::Value> = serde_json::from_str(CASES).unwrap();
        let mut checked = 0;
        for c in &cases {
            let tiles: Vec<Tile> = c["tiles"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| Tile {
                    handle: t["handle"].as_str().unwrap().into(),
                    title: t["title"].as_str().unwrap().into(),
                    image_url: t["imageUrl"].as_str().map(str::to_string),
                    product_count: t["productCount"].as_i64().unwrap(),
                })
                .collect();
            let name = c["name"].as_str().unwrap();
            let want = c["html"].as_str().unwrap();
            // A `data:` or `blob:` picture: React hoists a preload, Next keeps the page.
            if want.starts_with("<link rel=\"preload\"") {
                assert_eq!(blocks_collections_index_html(&tiles), None, "{name}");
                let kept: Vec<Tile> = tiles.into_iter().filter(|t| !t.image_url.as_deref().is_some_and(|u| u.starts_with("data:") || u.starts_with("blob:"))).collect();
                let got = blocks_collections_index_html(&kept).unwrap();
                // Every other tile is drawn as React draws it.
                for li in got.split("<li>").skip(1) {
                    assert!(want.contains(&format!("<li>{li}").replace("</ul></section>", "")), "{name}: {li}");
                }
            } else {
                assert_eq!(blocks_collections_index_html(&tiles).as_deref(), Some(want), "{name}");
            }
            checked += 1;
        }
        assert_eq!(checked, 4);
    }
}

//! The plain data an imported theme reads, as packages/core/src/theme-import/drops.ts types it
//! (`LiquidImageData`, `LiquidProductData`...). Money in hundredths of the page's currency
//! (paise in rupees), like the TypeScript side.
use chrono::{DateTime, Utc};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct ImageData {
    pub url: String,
    pub alt: Option<String>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    /// Our media id; none for an image only known by its URL.
    pub id: Option<String>,
    /// `media.variants`: the sized copies (`{ "640": { "webp": url } }`).
    pub variants: Option<Value>,
}

#[derive(Clone, Debug)]
pub struct VariantData {
    pub id: Uuid,
    pub title: String,
    pub price: i64,
    pub compare_at_price: Option<i64>,
    pub available: bool,
    pub inventory_quantity: i64,
    pub preorder: bool,
    pub sku: Option<String>,
    pub barcode: Option<String>,
    pub options: Vec<String>,
    pub image: Option<ImageData>,
    pub media: Vec<ImageData>,
    pub weight_grams: Option<i64>,
}

#[derive(Clone, Debug)]
pub struct ProductData {
    pub id: Uuid,
    pub handle: String,
    pub title: String,
    pub description_html: String,
    pub vendor: String,
    pub kind: String,
    pub tags: Vec<String>,
    pub images: Vec<ImageData>,
    pub variants: Vec<VariantData>,
    pub options: Vec<(String, Vec<String>)>,
    pub created_at: DateTime<Utc>,
    pub preorder: bool,
    pub collection_handles: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct CollectionData {
    /// A UUID, or `all` for Shopify's made-up `collections.all`.
    pub id: String,
    pub handle: String,
    pub title: String,
    pub description_html: String,
    pub image: Option<ImageData>,
    pub products_count: i64,
}

#[derive(Clone, Debug)]
pub struct LinkData {
    pub title: String,
    pub url: String,
    pub kind: String,
    pub links: Vec<LinkData>,
}

#[derive(Clone, Debug)]
pub struct MenuData {
    pub handle: String,
    pub title: String,
    pub links: Vec<LinkData>,
}

#[derive(Clone, Debug)]
pub struct ArticleData {
    pub id: Uuid,
    pub handle: String,
    pub title: String,
    pub url: String,
    pub author: String,
    pub excerpt_html: String,
    pub content_html: String,
    pub image: Option<ImageData>,
    pub tags: Vec<String>,
    pub published_at: Option<DateTime<Utc>>,
}

#[derive(Clone, Debug)]
pub struct BlogData {
    pub id: Uuid,
    pub handle: String,
    pub title: String,
    pub url: String,
    pub articles: Vec<ArticleData>,
}

#[derive(Clone, Debug)]
pub struct PageData {
    pub id: Uuid,
    pub handle: String,
    pub title: String,
    pub content_html: String,
}

#[derive(Clone, Debug)]
pub struct CartItem {
    pub variant_id: Uuid,
    pub quantity: i64,
    pub title: String,
    pub price: i64,
    pub line_price: i64,
    pub variant_title: String,
    pub image: Option<ImageData>,
    pub url: String,
}

#[derive(Clone, Debug, Default)]
pub struct CartData {
    pub item_count: i64,
    pub total_price: i64,
    pub items: Vec<CartItem>,
}

#[derive(Clone, Debug)]
pub struct PolicyData {
    pub kind: String,
    pub title: String,
    pub url: String,
}

#[derive(Clone, Debug)]
pub struct ShopData {
    pub name: String,
    pub email: String,
    pub phone: String,
    pub domain: String,
    pub url: String,
    pub currency: String,
    pub description: String,
    pub policies: Vec<PolicyData>,
}

/// One extra-field value (`LiquidFieldData`), references already resolved to `FieldRef`s.
#[derive(Clone, Debug)]
pub struct FieldData {
    pub key: String,
    pub kind: String,
    pub list: bool,
    pub measure: Option<String>,
    pub value: Value,
}

#[derive(Clone, Debug)]
pub struct MetafieldData {
    pub namespace: String,
    pub field: FieldData,
}

#[derive(Clone, Debug)]
pub struct MetaobjectData {
    pub id: Uuid,
    pub handle: String,
    pub kind: String,
    pub fields: Vec<FieldData>,
}

/// `BrowseFacets`.
#[derive(Clone, Debug, Default)]
pub struct Facets {
    pub in_stock: i64,
    pub out_of_stock: i64,
    pub gift_cards: i64,
    pub products: i64,
    pub price_min: Option<i64>,
    pub price_max: Option<i64>,
    pub product_types: Vec<(String, i64)>,
    pub vendors: Vec<(String, i64)>,
    pub tags: Vec<(String, i64)>,
    /// key, name, values
    pub options: Vec<(String, String, Vec<(String, i64)>)>,
    /// key, name, `list`|`boolean`, values
    pub metafields: Vec<(String, String, String, Vec<(String, i64)>)>,
}

/// `LiquidBrowseData`.
#[derive(Clone, Debug)]
pub struct BrowseData {
    pub products: Vec<ProductData>,
    pub total: i64,
    pub facets: Facets,
    pub filter_config: Option<Vec<super::listing::GroupConfig>>,
    pub filters: super::listing::Filters,
    pub sort: String,
    pub q: String,
    /// The search as typo-corrected when the words as typed found nothing (`BrowseResult.corrected`).
    pub corrected: Option<String>,
}

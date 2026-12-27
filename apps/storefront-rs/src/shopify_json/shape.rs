//! Ports of lib/shopify-json/shape.ts (listProduct, productDetail, collectionJson) and
//! lib/recommendations-json.ts (shopifyProductJson), fields in the same order as Next writes them.
use super::load::{Collection, Image, Loaded};
use crate::products::{numeric_id, rupees, NumId};
use crate::seo::iso;
use serde::{Serialize, Serializer};

/// A JS number: whole values without a fraction (`1`, not `1.0`).
#[derive(Clone, Copy)]
pub struct JsNum(pub f64);

impl Serialize for JsNum {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        if self.0.fract() == 0.0 && self.0.abs() < 1e21 {
            s.serialize_i64(self.0 as i64)
        } else {
            s.serialize_f64(self.0)
        }
    }
}

#[derive(Serialize, Clone)]
pub struct ImageOut {
    id: Option<NumId>,
    created_at: String,
    position: usize,
    updated_at: String,
    product_id: NumId,
    variant_ids: Vec<NumId>,
    src: String,
    width: Option<i32>,
    height: Option<i32>,
    alt: Option<String>,
}

fn images_of(l: &Loaded) -> Vec<ImageOut> {
    let p = &l.p;
    let product_id = numeric_id(&p.id);
    let at = iso(&p.created_at);
    let updated = iso(&p.updated_at);
    p.images
        .iter()
        .enumerate()
        .map(|(n, img)| ImageOut {
            id: img.id.as_ref().map(numeric_id),
            created_at: at.clone(),
            position: n + 1,
            updated_at: updated.clone(),
            product_id: product_id.clone(),
            variant_ids: l
                .variants
                .iter()
                .filter(|v| img.id.is_some() && v.image.as_ref().and_then(|i| i.id) == img.id)
                .map(|v| numeric_id(&v.id))
                .collect(),
            src: img.url.clone(),
            width: img.width,
            height: img.height,
            alt: Some(img.alt.clone()),
        })
        .collect()
}

fn variant_image(l: &Loaded, images: &[ImageOut], id: Option<uuid::Uuid>) -> Option<ImageOut> {
    let id = id?;
    let n = l.p.images.iter().position(|i| i.id == Some(id))?;
    images.get(n).cloned()
}

#[derive(Serialize)]
struct ListVariant {
    id: NumId,
    title: String,
    option1: Option<String>,
    option2: Option<String>,
    option3: Option<String>,
    sku: String,
    requires_shipping: bool,
    taxable: bool,
    featured_image: Option<ImageOut>,
    available: bool,
    price: String,
    grams: i32,
    compare_at_price: Option<String>,
    position: usize,
    product_id: NumId,
    created_at: String,
    updated_at: String,
}

#[derive(Serialize)]
struct OptionOut {
    name: String,
    position: usize,
    values: Vec<String>,
}

#[derive(Serialize)]
pub struct ListProduct {
    id: NumId,
    title: String,
    handle: String,
    body_html: String,
    published_at: String,
    created_at: String,
    updated_at: String,
    vendor: String,
    product_type: String,
    tags: Vec<String>,
    variants: Vec<ListVariant>,
    images: Vec<ImageOut>,
    options: Vec<OptionOut>,
}

fn options_of(l: &Loaded) -> Vec<OptionOut> {
    l.p.options
        .iter()
        .enumerate()
        .map(|(i, o)| OptionOut { name: o.name.clone(), position: i + 1, values: o.values.clone() })
        .collect()
}

pub fn list_product(l: &Loaded) -> ListProduct {
    let p = &l.p;
    let product_id = numeric_id(&p.id);
    let images = images_of(l);
    let at = iso(&p.created_at);
    let updated = iso(&p.updated_at);
    ListProduct {
        id: product_id.clone(),
        title: p.title.clone(),
        handle: p.handle.clone(),
        body_html: p.description_html.clone(),
        published_at: at.clone(),
        created_at: at.clone(),
        updated_at: updated.clone(),
        vendor: p.vendor.clone(),
        product_type: p.kind.clone(),
        tags: p.tags.clone(),
        variants: l
            .variants
            .iter()
            .enumerate()
            .map(|(n, v)| ListVariant {
                id: numeric_id(&v.id),
                title: v.title.clone(),
                option1: v.options.first().cloned(),
                option2: v.options.get(1).cloned(),
                option3: v.options.get(2).cloned(),
                sku: v.sku.clone().unwrap_or_default(),
                requires_shipping: true,
                taxable: true,
                featured_image: variant_image(l, &images, v.image.as_ref().and_then(|i| i.id)),
                available: v.available,
                price: rupees(v.price),
                grams: v.weight.unwrap_or(0),
                compare_at_price: v.compare_at.map(rupees),
                position: n + 1,
                product_id: product_id.clone(),
                created_at: at.clone(),
                updated_at: updated.clone(),
            })
            .collect(),
        images,
        options: options_of(l),
    }
}

#[derive(Serialize)]
struct DetailVariant {
    id: NumId,
    product_id: NumId,
    title: String,
    price: String,
    sku: String,
    position: usize,
    compare_at_price: Option<String>,
    fulfillment_service: &'static str,
    inventory_management: &'static str,
    option1: Option<String>,
    option2: Option<String>,
    option3: Option<String>,
    created_at: String,
    updated_at: String,
    taxable: bool,
    barcode: String,
    grams: i32,
    image_id: Option<NumId>,
    weight: JsNum,
    weight_unit: &'static str,
    requires_shipping: bool,
    price_currency: &'static str,
    available: bool,
}

#[derive(Serialize)]
struct DetailOption {
    product_id: NumId,
    name: String,
    position: usize,
    values: Vec<String>,
}

#[derive(Serialize)]
pub struct ProductDetail {
    id: NumId,
    title: String,
    body_html: String,
    vendor: String,
    product_type: String,
    created_at: String,
    handle: String,
    updated_at: String,
    published_at: String,
    template_suffix: Option<()>,
    published_scope: &'static str,
    tags: String,
    variants: Vec<DetailVariant>,
    options: Vec<DetailOption>,
    images: Vec<ImageOut>,
    image: Option<ImageOut>,
}

pub fn product_detail(l: &Loaded) -> ProductDetail {
    let p = &l.p;
    let product_id = numeric_id(&p.id);
    let images = images_of(l);
    let at = iso(&p.created_at);
    let updated = iso(&p.updated_at);
    ProductDetail {
        id: product_id.clone(),
        title: p.title.clone(),
        body_html: p.description_html.clone(),
        vendor: p.vendor.clone(),
        product_type: p.kind.clone(),
        created_at: at.clone(),
        handle: p.handle.clone(),
        updated_at: updated.clone(),
        published_at: at.clone(),
        template_suffix: None,
        published_scope: "global",
        tags: p.tags.join(", "),
        variants: l
            .variants
            .iter()
            .enumerate()
            .map(|(n, v)| DetailVariant {
                id: numeric_id(&v.id),
                product_id: product_id.clone(),
                title: v.title.clone(),
                price: rupees(v.price),
                sku: v.sku.clone().unwrap_or_default(),
                position: n + 1,
                compare_at_price: v.compare_at.map(rupees),
                fulfillment_service: "manual",
                inventory_management: "shopify",
                option1: v.options.first().cloned(),
                option2: v.options.get(1).cloned(),
                option3: v.options.get(2).cloned(),
                created_at: at.clone(),
                updated_at: updated.clone(),
                taxable: true,
                barcode: v.barcode.clone().unwrap_or_default(),
                grams: v.weight.unwrap_or(0),
                image_id: variant_image(l, &images, v.image.as_ref().and_then(|i| i.id)).and_then(|i| i.id),
                weight: JsNum(v.weight.unwrap_or(0) as f64 / 1000.0),
                weight_unit: "kg",
                requires_shipping: true,
                price_currency: "INR",
                available: v.available,
            })
            .collect(),
        options: l
            .p
            .options
            .iter()
            .enumerate()
            .map(|(i, o)| DetailOption {
                product_id: product_id.clone(),
                name: o.name.clone(),
                position: i + 1,
                values: o.values.clone(),
            })
            .collect(),
        image: images.first().cloned(),
        images,
    }
}

#[derive(Serialize)]
struct CollImageOut {
    id: Option<NumId>,
    created_at: String,
    src: String,
    alt: Option<String>,
    width: Option<i32>,
    height: Option<i32>,
}

#[derive(Serialize)]
pub struct CollectionOut {
    id: NumId,
    title: String,
    handle: String,
    description: String,
    published_at: String,
    updated_at: String,
    image: Option<CollImageOut>,
    products_count: i64,
}

pub fn collection_json(c: &Collection) -> CollectionOut {
    let at = iso(&c.updated_at);
    CollectionOut {
        id: numeric_id(&c.id),
        title: c.title.clone(),
        handle: c.handle.clone(),
        description: c.description_html.clone(),
        published_at: at.clone(),
        updated_at: at.clone(),
        // FeedCollection's image carries no id, so Next always writes null here.
        image: c.image.as_ref().map(|i| CollImageOut {
            id: None,
            created_at: at.clone(),
            src: i.url.clone(),
            alt: Some(i.alt.clone()),
            width: i.width,
            height: i.height,
        }),
        products_count: c.products_count,
    }
}

// ---- shopifyProductJson (/products/<h>.js, /recommendations/products.json) ----
#[derive(Serialize, Clone)]
struct AjaxImage {
    id: Option<NumId>,
    src: String,
    alt: String,
    width: Option<i32>,
    height: Option<i32>,
    position: usize,
}

#[derive(Serialize)]
struct AjaxVariant {
    id: NumId,
    title: String,
    option1: Option<String>,
    option2: Option<String>,
    option3: Option<String>,
    sku: String,
    requires_shipping: bool,
    taxable: bool,
    featured_image: Option<AjaxImage>,
    available: bool,
    name: String,
    public_title: Option<String>,
    options: Vec<String>,
    price: i64,
    weight: i32,
    compare_at_price: Option<i64>,
    inventory_management: &'static str,
    barcode: String,
}

#[derive(Serialize)]
struct Preview {
    src: String,
    width: Option<i32>,
    height: Option<i32>,
}

#[derive(Serialize)]
struct AjaxMedia {
    #[serde(flatten)]
    image: AjaxImage,
    media_type: &'static str,
    preview_image: Preview,
}

#[derive(Serialize)]
pub struct AjaxProduct {
    id: NumId,
    title: String,
    handle: String,
    description: String,
    published_at: String,
    created_at: String,
    vendor: String,
    #[serde(rename = "type")]
    kind: String,
    tags: Vec<String>,
    price: i64,
    price_min: i64,
    price_max: i64,
    available: bool,
    price_varies: bool,
    compare_at_price: Option<i64>,
    compare_at_price_min: i64,
    compare_at_price_max: i64,
    compare_at_price_varies: bool,
    variants: Vec<AjaxVariant>,
    images: Vec<String>,
    featured_image: Option<String>,
    options: Vec<OptionOut>,
    url: String,
    media: Vec<AjaxMedia>,
}

/// JS encodeURIComponent.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        let keep = b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b);
        if keep {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub fn shopify_product_json(l: &Loaded) -> AjaxProduct {
    let p = &l.p;
    let prices: Vec<i64> = l.variants.iter().map(|v| v.price).collect();
    let compares: Vec<i64> = l.variants.iter().map(|v| v.compare_at.unwrap_or(0)).collect();
    let min = |xs: &[i64]| xs.iter().copied().min().unwrap_or(0);
    let max = |xs: &[i64]| xs.iter().copied().max().unwrap_or(0);
    let first = l.variants.iter().find(|v| v.available).or(l.variants.first());
    let image = |i: &Image, position: usize| AjaxImage {
        id: i.id.as_ref().map(numeric_id),
        src: i.url.clone(),
        alt: if i.alt.is_empty() { p.title.clone() } else { i.alt.clone() },
        width: i.width,
        height: i.height,
        position,
    };
    let created = iso(&p.created_at);
    AjaxProduct {
        id: numeric_id(&p.id),
        title: p.title.clone(),
        handle: p.handle.clone(),
        description: p.description_html.clone(),
        published_at: created.clone(),
        created_at: created,
        vendor: p.vendor.clone(),
        kind: p.kind.clone(),
        tags: p.tags.clone(),
        price: first.map(|v| v.price).unwrap_or_else(|| min(&prices)),
        price_min: min(&prices),
        price_max: max(&prices),
        available: l.variants.iter().any(|v| v.available),
        price_varies: min(&prices) != max(&prices),
        compare_at_price: first.and_then(|v| v.compare_at),
        compare_at_price_min: min(&compares),
        compare_at_price_max: max(&compares),
        compare_at_price_varies: min(&compares) != max(&compares),
        variants: l
            .variants
            .iter()
            .map(|v| {
                let default = v.title == "Default Title";
                AjaxVariant {
                    id: numeric_id(&v.id),
                    title: v.title.clone(),
                    option1: v.options.first().cloned(),
                    option2: v.options.get(1).cloned(),
                    option3: v.options.get(2).cloned(),
                    sku: v.sku.clone().unwrap_or_default(),
                    requires_shipping: true,
                    taxable: true,
                    featured_image: v.image.as_ref().map(|i| image(i, 1)),
                    available: v.available,
                    name: if default { p.title.clone() } else { format!("{} - {}", p.title, v.title) },
                    public_title: if default { None } else { Some(v.title.clone()) },
                    options: v.options.clone(),
                    price: v.price,
                    weight: v.weight.unwrap_or(0),
                    compare_at_price: v.compare_at,
                    inventory_management: "shopify",
                    barcode: v.barcode.clone().unwrap_or_default(),
                }
            })
            .collect(),
        images: p.images.iter().map(|i| i.url.clone()).collect(),
        featured_image: p.images.first().map(|i| i.url.clone()),
        options: options_of(l),
        url: format!("/products/{}", encode_uri_component(&p.handle)),
        media: p
            .images
            .iter()
            .enumerate()
            .map(|(n, i)| AjaxMedia {
                image: image(i, n + 1),
                media_type: "image",
                preview_image: Preview { src: i.url.clone(), width: i.width, height: i.height },
            })
            .collect(),
    }
}

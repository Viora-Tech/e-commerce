//! `LiquidDataCache` (core theme-import/cache.ts) in Rust: what a render reads lazily. A read
//! answers at once from what is loaded; a miss returns `None` and notes the load, `missing()`
//! says some read missed, and `fill()` runs the noted loads in a few batched queries. A render
//! runs, fills, and runs again until nothing is missing (the TS engine does the same).
use super::db::Tx;
use super::listing::{browse, Query};
use super::model::*;
use super::pricing::MarketPricing;
use super::products::{all_collection, collections_product_handles, products_by_handles};
use super::reviews::{self, ReviewsApp};
use super::source;
use super::{AnyErr, LazyData};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

/// A collection lists this many products (Shopify's default page).
pub const COLLECTION_PAGE_SIZE: i64 = 50;

type Store<T> = HashMap<String, Option<Arc<T>>>;

#[derive(Default)]
struct State {
    products: Store<ProductData>,
    want_products: Vec<String>,
    collections: Store<CollectionData>,
    want_collections: Vec<String>,
    collection_handles: HashMap<String, Arc<Vec<String>>>,
    want_collection_handles: Vec<String>,
    listings: Store<BrowseData>,
    want_listings: Vec<(String, Option<String>, Query)>,
    menus: Store<MenuData>,
    want_menus: Vec<String>,
    blogs: Store<BlogData>,
    want_blogs: Vec<String>,
    pages: Store<PageData>,
    want_pages: Vec<String>,
    images: Store<ImageData>,
    want_images: Vec<String>,
    metafields: HashMap<String, Arc<Vec<MetafieldData>>>,
    want_metafields: [Vec<Uuid>; 2],
    entries: HashMap<Uuid, Option<Arc<MetaobjectData>>>,
    want_entries: Vec<Uuid>,
    types: HashMap<String, Option<Arc<Vec<Uuid>>>>,
    want_types: Vec<String>,
    /// The Reviews app (outer None: not read yet; read once, when ratings or Judge.me are wanted).
    reviews: Option<Option<ReviewsApp>>,
    judgeme: Option<Option<Arc<serde_json::Value>>>,
    want_judgeme: bool,
}

fn want<T: PartialEq + Clone>(list: &mut Vec<T>, key: &T) {
    if !list.contains(key) {
        list.push(key.clone());
    }
}

pub struct DataCache {
    state: Mutex<State>,
    /// The store's active collections, A to Z (`collectionList`), loaded up front.
    pub collection_list: Vec<Arc<CollectionData>>,
    pricing: Option<MarketPricing>,
}

const OWNERS: [&str; 2] = ["product", "collection"];

impl DataCache {
    pub fn new(collection_list: Vec<CollectionData>, pricing: Option<MarketPricing>) -> Self {
        let collection_list: Vec<Arc<CollectionData>> = collection_list.into_iter().map(Arc::new).collect();
        let mut state = State::default();
        for c in &collection_list {
            state.collections.insert(c.handle.clone(), Some(c.clone()));
        }
        DataCache { state: Mutex::new(state), collection_list, pricing }
    }

    pub fn pricing(&self) -> Option<&MarketPricing> {
        self.pricing.as_ref()
    }

    /// Runs every noted load (`fill`).
    pub async fn fill(&self, tx: &Tx<'_>) -> Result<(), AnyErr> {
        let (products, collections, handles, listings, menus, blogs, pages, images, mf, entries, types, judgeme, app) = {
            let mut s = self.state.lock().unwrap();
            let judgeme = std::mem::take(&mut s.want_judgeme);
            (
                std::mem::take(&mut s.want_products),
                std::mem::take(&mut s.want_collections),
                std::mem::take(&mut s.want_collection_handles),
                std::mem::take(&mut s.want_listings),
                std::mem::take(&mut s.want_menus),
                std::mem::take(&mut s.want_blogs),
                std::mem::take(&mut s.want_pages),
                std::mem::take(&mut s.want_images),
                std::mem::take(&mut s.want_metafields),
                std::mem::take(&mut s.want_entries),
                std::mem::take(&mut s.want_types),
                judgeme,
                s.reviews.clone(),
            )
        };
        // `reviewsLiquidSource`: the app is read when product fields or Judge.me are wanted.
        let app = match app {
            Some(a) => a,
            None if judgeme || !mf[0].is_empty() => {
                let a = reviews::load(tx).await?;
                self.state.lock().unwrap().reviews = Some(a.clone());
                a
            }
            None => None,
        };
        let pricing = self.pricing.as_ref();
        // Independent batches go out together (tokio-postgres pipelines them on the connection).
        let load_products = async {
            if products.is_empty() { Ok(HashMap::new()) } else { products_by_handles(tx, &products, pricing).await }
        };
        let load_collections = async {
            let mut out = vec![];
            for h in &collections {
                // Only `all` is not preloaded: any other handle is not an active collection.
                out.push(if h == "all" { Some(Arc::new(all_collection(tx).await?)) } else { None });
            }
            Ok::<_, AnyErr>(out)
        };
        let load_handles = async {
            if handles.is_empty() { Ok(HashMap::new()) } else { collections_product_handles(tx, &handles, COLLECTION_PAGE_SIZE as usize).await }
        };
        let load_listings = async {
            let mut out = vec![];
            for (_, collection, query) in &listings {
                out.push(browse(tx, collection.as_deref(), query, COLLECTION_PAGE_SIZE, pricing).await?);
            }
            Ok::<_, AnyErr>(out)
        };
        let load_menus = async { if menus.is_empty() { Ok(HashMap::new()) } else { source::menus(tx, &menus).await } };
        let load_blogs = async { if blogs.is_empty() { Ok(HashMap::new()) } else { source::blogs(tx, &blogs).await } };
        let load_pages = async { if pages.is_empty() { Ok(HashMap::new()) } else { source::pages(tx, &pages).await } };
        let load_images = async { if images.is_empty() { Ok(HashMap::new()) } else { source::images(tx, &images).await } };
        let (mut found_p, found_c, mut found_h, found_l, mut found_m, mut found_b, mut found_pg, mut found_i) = tokio::try_join!(
            load_products, load_collections, load_handles, load_listings, load_menus, load_blogs, load_pages, load_images
        )?;
        {
            let mut s = self.state.lock().unwrap();
            for h in products {
                let p = found_p.remove(&h).map(Arc::new);
                s.products.insert(h, p);
            }
            for (h, c) in collections.into_iter().zip(found_c) {
                s.collections.insert(h, c);
            }
            for h in handles {
                let list = found_h.remove(&h).unwrap_or_default();
                s.collection_handles.insert(h, Arc::new(list));
            }
            for ((key, _, _), l) in listings.into_iter().zip(found_l) {
                s.listings.insert(key, Some(Arc::new(l)));
            }
            for h in menus {
                let m = found_m.remove(&h).map(Arc::new);
                s.menus.insert(h, m);
            }
            for h in blogs {
                let b = found_b.remove(&h).map(Arc::new);
                s.blogs.insert(h, b);
            }
            for h in pages {
                let p = found_pg.remove(&h).map(Arc::new);
                s.pages.insert(h, p);
            }
            for u in images {
                let i = found_i.remove(&u).map(Arc::new);
                s.images.insert(u, i);
            }
        }
        // Extra fields, entries, content types and Judge.me also go out together.
        let load_judgeme = async {
            match (&app, judgeme) {
                (Some(a), true) => Ok::<_, AnyErr>(Some(Arc::new(reviews::judgeme(tx, a).await?))),
                _ => Ok(None),
            }
        };
        let stars = app.as_ref().is_some_and(|a| a.stars_on_cards);
        let load_fields = |i: usize| {
            let ids = &mf[i];
            async move {
                if ids.is_empty() {
                    return Ok::<_, AnyErr>(None);
                }
                let mut data = source::metafields(tx, OWNERS[i], ids).await?;
                if OWNERS[i] == "product" && stars {
                    reviews::with_review_metafields(&mut data.metafields, &reviews::ratings(tx, ids).await?);
                }
                Ok(Some(data))
            }
        };
        let load_entries = async {
            if entries.is_empty() { Ok(None) } else { source::metaobjects(tx, Some(&entries), None).await.map(Some) }
        };
        let load_types = async {
            let mut out = vec![];
            for t in &types {
                out.push(source::metaobjects(tx, None, Some(t)).await?);
            }
            Ok::<_, AnyErr>(out)
        };
        let (found_j, fields_p, fields_c, found_e, found_t) =
            tokio::try_join!(load_judgeme, load_fields(0), load_fields(1), load_entries, load_types)?;
        let mut s = self.state.lock().unwrap();
        if judgeme {
            s.judgeme = Some(found_j);
        }
        for (i, data) in [fields_p, fields_c].into_iter().enumerate() {
            let Some(data) = data else { continue };
            for e in data.entries {
                s.entries.insert(e.id, Some(Arc::new(e)));
            }
            let mut by = data.metafields;
            for id in &mf[i] {
                let list = by.remove(id).unwrap_or_default();
                s.metafields.insert(format!("{}:{id}", OWNERS[i]), Arc::new(list));
            }
        }
        if let Some(data) = found_e {
            for e in data.entries {
                s.entries.insert(e.id, Some(Arc::new(e)));
            }
            for id in &entries {
                s.entries.entry(*id).or_insert(None);
            }
        }
        for (t, data) in types.into_iter().zip(found_t) {
            let ids: Vec<Uuid> = data.entries.iter().filter(|e| e.kind == t).map(|e| e.id).collect();
            for e in data.entries {
                s.entries.insert(e.id, Some(Arc::new(e)));
            }
            s.types.insert(t, Some(Arc::new(ids)));
        }
        Ok(())
    }
}

/// The listing key (`JSON.stringify([collectionId, query])`).
fn listing_key(collection: Option<&str>, query: &Query) -> String {
    format!("{collection:?}|{query:?}")
}

impl LazyData for DataCache {
    fn product(&self, handle: &str) -> Option<Arc<ProductData>> {
        let mut s = self.state.lock().unwrap();
        if let Some(p) = s.products.get(handle) {
            return p.clone();
        }
        want(&mut s.want_products, &handle.to_string());
        None
    }

    fn collection(&self, handle: &str) -> Option<Arc<CollectionData>> {
        let mut s = self.state.lock().unwrap();
        if let Some(c) = s.collections.get(handle) {
            return c.clone();
        }
        want(&mut s.want_collections, &handle.to_string());
        None
    }

    fn collection_product_handles(&self, handle: &str) -> Option<Arc<Vec<String>>> {
        let mut s = self.state.lock().unwrap();
        if let Some(c) = s.collection_handles.get(handle) {
            return Some(c.clone());
        }
        want(&mut s.want_collection_handles, &handle.to_string());
        None
    }

    fn listing(&self, collection: Option<&str>, query: &Query) -> Option<Arc<BrowseData>> {
        let key = listing_key(collection, query);
        let mut s = self.state.lock().unwrap();
        if let Some(l) = s.listings.get(&key) {
            return l.clone();
        }
        if !s.want_listings.iter().any(|(k, _, _)| *k == key) {
            s.want_listings.push((key, collection.map(String::from), query.clone()));
        }
        None
    }

    fn menu(&self, handle: &str) -> Option<Arc<MenuData>> {
        let mut s = self.state.lock().unwrap();
        if let Some(m) = s.menus.get(handle) {
            return m.clone();
        }
        want(&mut s.want_menus, &handle.to_string());
        None
    }

    fn blog(&self, handle: &str) -> Option<Arc<BlogData>> {
        let mut s = self.state.lock().unwrap();
        if let Some(b) = s.blogs.get(handle) {
            return b.clone();
        }
        want(&mut s.want_blogs, &handle.to_string());
        None
    }

    fn page(&self, handle: &str) -> Option<Arc<PageData>> {
        let mut s = self.state.lock().unwrap();
        if let Some(p) = s.pages.get(handle) {
            return p.clone();
        }
        want(&mut s.want_pages, &handle.to_string());
        None
    }

    fn image(&self, url: &str) -> Option<Arc<ImageData>> {
        let mut s = self.state.lock().unwrap();
        if let Some(i) = s.images.get(url) {
            return i.clone();
        }
        want(&mut s.want_images, &url.to_string());
        None
    }

    fn metafields(&self, owner: &str, id: Uuid) -> Option<Arc<Vec<MetafieldData>>> {
        let i = OWNERS.iter().position(|o| *o == owner)?;
        let mut s = self.state.lock().unwrap();
        if let Some(m) = s.metafields.get(&format!("{owner}:{id}")) {
            return Some(m.clone());
        }
        want(&mut s.want_metafields[i], &id);
        None
    }

    fn metaobject(&self, id: Uuid) -> Option<Arc<MetaobjectData>> {
        let mut s = self.state.lock().unwrap();
        if let Some(e) = s.entries.get(&id) {
            return e.clone();
        }
        want(&mut s.want_entries, &id);
        None
    }

    fn metaobject_type(&self, kind: &str) -> Option<Vec<Arc<MetaobjectData>>> {
        let mut s = self.state.lock().unwrap();
        if let Some(ids) = s.types.get(kind) {
            let ids = ids.clone()?;
            return Some(ids.iter().filter_map(|id| s.entries.get(id).cloned().flatten()).collect());
        }
        want(&mut s.want_types, &kind.to_string());
        None
    }

    fn judgeme(&self) -> Option<Arc<serde_json::Value>> {
        let mut s = self.state.lock().unwrap();
        if let Some(j) = &s.judgeme {
            return j.clone();
        }
        s.want_judgeme = true;
        None
    }

    fn missing(&self) -> bool {
        let s = self.state.lock().unwrap();
        !(!s.want_judgeme
            && s.want_products.is_empty()
            && s.want_collections.is_empty()
            && s.want_collection_handles.is_empty()
            && s.want_listings.is_empty()
            && s.want_menus.is_empty()
            && s.want_blogs.is_empty()
            && s.want_pages.is_empty()
            && s.want_images.is_empty()
            && s.want_metafields.iter().all(|w| w.is_empty())
            && s.want_entries.is_empty()
            && s.want_types.is_empty())
    }
}


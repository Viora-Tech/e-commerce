//! `LinklistDrop`/`LinkDrop`, `PageDrop`, `BlogDrop` and `ArticleDrop`
//! (core theme-import/resource-drops.ts) over the page data. `link.object` is a getter: the
//! collection, product, page or blog the link's path names, looked up lazily on each read.

use super::collection::CollectionDrop;
use super::common::{date, image_or_null, inherited, key_list, str_list, Data};
use super::metafields::MetafieldsDrop;
use super::product::ProductDrop;
use crate::liquid::value::{Drop, Value};
use crate::pages::data::drops::{handleize, path_handle};
use crate::pages::data::model::{ArticleData, BlogData, LinkData, MenuData, PageData};
use std::any::Any;
use std::sync::Arc;

const LINK_KEYS: [&str; 10] =
    ["title", "url", "type", "handle", "links", "levels", "active", "current", "child_active", "child_current"];

fn levels(links: &[Arc<LinkDrop>]) -> f64 {
    links.iter().map(|l| l.levels).fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.max(x)))).map_or(0.0, |m| m + 1.0)
}

fn links_value(links: &[Arc<LinkDrop>]) -> Value {
    Value::from(links.iter().map(|l| Value::Drop(l.clone() as Arc<dyn Drop>)).collect::<Vec<_>>())
}

pub struct LinkDrop {
    link: LinkData,
    handle: String,
    links: Value,
    levels: f64,
    data: Data,
}

impl LinkDrop {
    fn new(link: &LinkData, data: &Data) -> Arc<LinkDrop> {
        let links: Vec<Arc<LinkDrop>> = link.links.iter().map(|l| LinkDrop::new(l, data)).collect();
        Arc::new(LinkDrop {
            handle: handleize(&link.title),
            levels: levels(&links),
            links: links_value(&links),
            link: LinkData { links: Vec::new(), ..link.clone() },
            data: data.clone(),
        })
    }

    /// `get object()`.
    fn object(&self) -> Value {
        let (url, data) = (&self.link.url, &self.data);
        if let Some(h) = path_handle(url, "collections") {
            return data.collection(&h).map_or(Value::Null, |c| CollectionDrop::new(c, data.clone()).into_value());
        }
        if let Some(h) = path_handle(url, "products") {
            return data.product(&h).map_or(Value::Null, |p| ProductDrop::new(p, data.clone()).into_value());
        }
        if let Some(h) = path_handle(url, "pages") {
            return data.page(&h).map_or(Value::Null, |p| PageDrop::new(&p).into_value());
        }
        if let Some(h) = path_handle(url, "blogs") {
            return data.blog(&h).map_or(Value::Null, |b| BlogDrop::new(&b).into_value());
        }
        Value::Null
    }
}

impl Drop for LinkDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "title" => Value::from(self.link.title.as_str()),
            "url" => Value::from(self.link.url.as_str()),
            "type" => Value::from(self.link.kind.as_str()),
            "handle" => Value::from(self.handle.as_str()),
            "links" => self.links.clone(),
            "levels" => Value::Num(self.levels),
            "active" | "current" | "child_active" | "child_current" => Value::Bool(false),
            "object" => self.object(),
            _ => inherited(key, None).unwrap_or(Value::Undefined),
        }
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&LINK_KEYS)
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// `LinklistDrop`: a menu.
pub struct LinklistDrop {
    handle: Arc<str>,
    title: Arc<str>,
    links: Value,
    levels: f64,
}

impl LinklistDrop {
    pub fn new(m: &MenuData, data: &Data) -> Self {
        let links: Vec<Arc<LinkDrop>> = m.links.iter().map(|l| LinkDrop::new(l, data)).collect();
        LinklistDrop { handle: Arc::from(m.handle.as_str()), title: Arc::from(m.title.as_str()), levels: levels(&links), links: links_value(&links) }
    }
    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for LinklistDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "handle" => Value::Str(self.handle.clone()),
            "title" => Value::Str(self.title.clone()),
            "links" => self.links.clone(),
            "levels" => Value::Num(self.levels),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::Str(self.handle.clone()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&["handle", "title", "links", "levels"])
    }
    fn identity(&self) -> Option<Arc<str>> {
        Some(self.handle.clone())
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// `PageDrop`.
pub struct PageDrop {
    p: PageData,
    metafields: Value,
}

impl PageDrop {
    pub fn new(p: &PageData) -> Self {
        PageDrop { p: p.clone(), metafields: MetafieldsDrop::none().into_value() }
    }
    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for PageDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "id" => Value::from(self.p.id.to_string()),
            "handle" => Value::from(self.p.handle.as_str()),
            "title" => Value::from(self.p.title.as_str()),
            "url" => Value::from(format!("/pages/{}", self.p.handle)),
            "content" => Value::from(self.p.content_html.as_str()),
            "metafields" => self.metafields.clone(),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.p.handle.as_str()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&["id", "handle", "title", "url", "content", "metafields"])
    }
    fn identity(&self) -> Option<Arc<str>> {
        Some(Arc::from(self.p.id.to_string()))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

const ARTICLE_KEYS: [&str; 15] = [
    "id", "handle", "title", "url", "author", "excerpt", "excerpt_or_content", "content", "image", "tags",
    "published_at", "created_at", "comments_count", "comments", "metafields",
];

/// `ArticleDrop`.
pub struct ArticleDrop {
    a: ArticleData,
    image: Value,
    tags: Value,
    comments: Value,
    metafields: Value,
}

impl ArticleDrop {
    pub fn new(a: &ArticleData) -> Self {
        ArticleDrop {
            image: image_or_null(a.image.as_ref()),
            tags: str_list(&a.tags),
            comments: Value::from(Vec::<Value>::new()),
            metafields: MetafieldsDrop::none().into_value(),
            a: a.clone(),
        }
    }
    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for ArticleDrop {
    fn get(&self, key: &str) -> Value {
        let a = &self.a;
        match key {
            "id" => Value::from(a.id.to_string()),
            "handle" => Value::from(a.handle.as_str()),
            "title" => Value::from(a.title.as_str()),
            "url" => Value::from(a.url.as_str()),
            "author" => Value::from(a.author.as_str()),
            "excerpt" => Value::from(a.excerpt_html.as_str()),
            "excerpt_or_content" => Value::from(if a.excerpt_html.is_empty() { a.content_html.as_str() } else { a.excerpt_html.as_str() }),
            "content" => Value::from(a.content_html.as_str()),
            "image" => self.image.clone(),
            "tags" => self.tags.clone(),
            "published_at" | "created_at" => a.published_at.as_ref().map_or(Value::Null, date),
            "comments_count" => Value::Num(0.0),
            "comments" => self.comments.clone(),
            "metafields" => self.metafields.clone(),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.a.handle.as_str()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&ARTICLE_KEYS)
    }
    fn identity(&self) -> Option<Arc<str>> {
        Some(Arc::from(self.a.id.to_string()))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// `BlogDrop`.
pub struct BlogDrop {
    b: Arc<BlogData>,
    articles: Value,
    tags: Value,
}

impl BlogDrop {
    pub fn new(b: &BlogData) -> Self {
        let mut tags: Vec<String> = Vec::new();
        for t in b.articles.iter().flat_map(|a| a.tags.iter()) {
            if !tags.contains(t) {
                tags.push(t.clone());
            }
        }
        BlogDrop {
            articles: Value::from(b.articles.iter().map(|a| ArticleDrop::new(a).into_value()).collect::<Vec<_>>()),
            tags: str_list(&tags),
            b: Arc::new(BlogData { articles: Vec::new(), ..b.clone() }),
        }
    }
    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for BlogDrop {
    fn get(&self, key: &str) -> Value {
        let b = &self.b;
        match key {
            "id" => Value::from(b.id.to_string()),
            "handle" => Value::from(b.handle.as_str()),
            "title" => Value::from(b.title.as_str()),
            "url" => Value::from(b.url.as_str()),
            "articles" => self.articles.clone(),
            "articles_count" => match &self.articles {
                Value::Array(a) => Value::Num(a.len() as f64),
                _ => Value::Num(0.0),
            },
            "all_tags" | "tags" => self.tags.clone(),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.b.handle.as_str()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&["id", "handle", "title", "url", "articles", "articles_count", "all_tags", "tags"])
    }
    fn identity(&self) -> Option<Arc<str>> {
        Some(Arc::from(self.b.id.to_string()))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

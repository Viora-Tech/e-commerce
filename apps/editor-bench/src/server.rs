//! The editor's tiny web server. The page state lives in the browser; every change posts the
//! page (or one section) here, the chosen engine renders it (timed), the other engine renders
//! the same thing so the page can show whether both outputs are byte-equal.

use crate::bench;
use crate::jin::JinjaSide;
use crate::liq::LiquidSide;
use crate::theme::{document, Theme};
use axum::extract::State;
use axum::http::header;
use axum::response::{Html, IntoResponse};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Instant;

struct Shared {
    theme: Theme,
    page: Value,
    liquid: LiquidSide,
    jinja: JinjaSide,
}

type S = State<Arc<Shared>>;

const INDEX: &str = include_str!("../static/index.html");
const APP_JS: &str = include_str!("../static/app.js");
const APP_CSS: &str = include_str!("../static/app.css");

pub fn serve(theme: Theme, page: Value, port: u16) {
    let liquid = LiquidSide::new(&theme).expect("liquid templates");
    let jinja = JinjaSide::new(&theme).expect("jinja templates");
    let shared = Arc::new(Shared { theme, page, liquid, jinja });
    let app = Router::new()
        .route("/", get(index))
        .route("/liquid", get(index))
        .route("/jinja", get(index))
        .route("/app.js", get(|| async { ([(header::CONTENT_TYPE, "text/javascript; charset=utf-8")], APP_JS) }))
        .route("/app.css", get(|| async { ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], APP_CSS) }))
        .route("/api/state", get(state))
        .route("/api/render", post(render))
        .route("/api/bench", post(run_bench))
        .with_state(shared);
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().expect("tokio");
    rt.block_on(async move {
        let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
        let listener = tokio::net::TcpListener::bind(addr).await.expect("bind");
        println!("editor-bench on http://localhost:{port}  (Liquid: /liquid, MiniJinja: /jinja)");
        axum::serve(listener, app).await.expect("serve");
    });
}

async fn index() -> Html<&'static str> {
    Html(INDEX)
}

async fn state(State(s): S) -> impl IntoResponse {
    let schema = |copy: &crate::theme::ThemeCopy| -> Value {
        copy.sections.iter().map(|f| (f.kind.clone(), json!({ "schema": f.schema, "source": f.source }))).collect::<serde_json::Map<_, _>>().into()
    };
    let snippets = |copy: &crate::theme::ThemeCopy| -> Value { copy.snippets.iter().map(|(k, v)| (k.clone(), Value::from(v.as_str()))).collect::<serde_json::Map<_, _>>().into() };
    Json(json!({
        "page": s.page,
        "liquid": { "sections": schema(&s.theme.liquid), "snippets": snippets(&s.theme.liquid) },
        "jinja": { "sections": schema(&s.theme.jinja), "snippets": snippets(&s.theme.jinja) },
    }))
}

#[derive(Deserialize)]
struct RenderReq {
    engine: String,
    page: Value,
    /// Only this section (one setting changed); otherwise the whole page.
    section: Option<String>,
}

fn timed(f: impl FnOnce() -> Result<String, String>) -> (Result<String, String>, f64) {
    let a = Instant::now();
    let r = f();
    (r, a.elapsed().as_nanos() as f64 / 1000.0)
}

async fn render(State(s): S, Json(req): Json<RenderReq>) -> impl IntoResponse {
    let one = req.section.as_ref().and_then(|id| req.page.as_array()?.iter().find(|x| x["id"].as_str() == Some(id.as_str())).cloned());
    let run_liquid = || match &one {
        Some(sec) => s.liquid.render_section(sec),
        None => s.liquid.render_page(&req.page),
    };
    let run_jinja = || match &one {
        Some(sec) => s.jinja.render_section(sec),
        None => s.jinja.render_page(&req.page),
    };
    let ((mine, us), (other, other_us)) = if req.engine == "jinja" {
        (timed(run_jinja), timed(run_liquid))
    } else {
        (timed(run_liquid), timed(run_jinja))
    };
    let html = match mine {
        Ok(h) => h,
        Err(e) => return Json(json!({ "error": e })),
    };
    let other = other.unwrap_or_else(|e| format!("error: {e}"));
    let matched = html == other;
    let (a, b) = if req.engine == "jinja" { (&other, &html) } else { (&html, &other) };
    let diff = bench::first_difference(a, b);
    let size = html.len();
    let copy = if req.engine == "jinja" { &s.theme.jinja } else { &s.theme.liquid };
    let body = if one.is_some() { html } else { document(&copy.css(), &html) };
    Json(json!({
        "html": body, "render_us": us, "other_us": other_us, "size": size,
        "match": matched, "difference": diff, "section": req.section,
    }))
}

#[derive(Deserialize)]
struct BenchReq {
    n: Option<usize>,
}

async fn run_bench(State(s): S, Json(req): Json<BenchReq>) -> impl IntoResponse {
    let n = req.n.unwrap_or(1000).clamp(20, 20_000);
    let r = tokio::task::spawn_blocking(move || {
        let page = s.page.clone();
        let r = bench::run(&s.theme, &page, n);
        let table = bench::table(&r);
        (r, table)
    })
    .await;
    match r {
        Ok((r, table)) => Json(json!({ "report": r, "table": table })),
        Err(e) => Json(json!({ "error": e.to_string() })),
    }
}

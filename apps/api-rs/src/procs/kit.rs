#![allow(dead_code)]
//! Porting kit: the shapes most reads repeat, so a Drizzle select becomes one call. Column
//! aliases are the answer's keys (`select "seo_title" as "seoTitle"`), in select order, each
//! cell read like [`cell`] (Drizzle's mapping for schema columns). tools/gen.ts drafts the SQL.
use super::{cell, query_c, query_opt_c, Out, R};
use crate::rpc::{RpcError, V};
use crate::Ctx;
use tokio_postgres::types::ToSql;
use tokio_postgres::Row;

type P<'a> = &'a [&'a (dyn ToSql + Sync)];

/// A row as an object keyed by its column names.
pub fn obj(r: &Row) -> V {
    V::O(r.columns().iter().enumerate().map(|(i, c)| (c.name().to_string(), cell(r, i))).collect())
}

/// Every row as objects (`tx.select({...}).from(t)...`).
pub async fn rows(ctx: &Ctx<'_>, sql: &str, p: P<'_>) -> R<Vec<V>> {
    Ok(query_c(ctx, sql, p).await?.iter().map(obj).collect())
}

/// The rows as a JSON array answer.
pub async fn list(ctx: &Ctx<'_>, sql: &str, p: P<'_>) -> R<V> {
    Ok(V::A(rows(ctx, sql, p).await?))
}

/// `const [row] = await ...; return row ?? null`.
pub async fn one(ctx: &Ctx<'_>, sql: &str, p: P<'_>) -> R<V> {
    Ok(query_opt_c(ctx, sql, p).await?.as_ref().map(obj).unwrap_or(V::Null))
}

/// The first column of the first row as an int (`count()`); 0 when there is no row.
pub async fn int(ctx: &Ctx<'_>, sql: &str, p: P<'_>) -> R<i64> {
    Ok(match query_opt_c(ctx, sql, p).await? {
        Some(r) => match cell(&r, 0) {
            V::I(n) => n,
            _ => 0,
        },
        None => 0,
    })
}

/// oRPC `NOT_FOUND` with TS's message.
pub fn not_found(msg: &'static str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

/// oRPC `BAD_REQUEST` with TS's message.
pub fn bad_request(msg: &'static str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// A uuid read with `In::uuid` as a Postgres parameter.
pub fn id(s: &str) -> R<uuid::Uuid> {
    s.parse().map_err(|_| super::bad_input("uuid"))
}

/// `{ items, total }`.
pub fn page(items: Vec<V>, total: i64) -> V {
    V::obj().set("items", V::A(items)).set("total", total).build()
}

/// `tx.select().from(t)` + `tail` (where / order / limit), rows as TS has them.
pub async fn table_rows(ctx: &Ctx<'_>, t: &super::Table, tail: &str, p: P<'_>) -> R<Vec<V>> {
    // rust-api-ok: a generated column list (tables.rs) plus the caller's fixed tail
    let sql = format!("{} {}", t.select(), tail);
    Ok(query_c(ctx, &sql, p).await?.iter().map(|r| t.obj(r)).collect())
}

/// `const [row] = await tx.select().from(t).where(...); return row ?? null`.
pub async fn table_one(ctx: &Ctx<'_>, t: &super::Table, tail: &str, p: P<'_>) -> R<V> {
    Ok(table_rows(ctx, t, tail, p).await?.into_iter().next().unwrap_or(V::Null))
}

/// The store's installed app ids (`getStoreApps(...).installed`).
pub async fn installed(ctx: &Ctx<'_>) -> R<Vec<String>> {
    let row = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let apps: Option<serde_json::Value> = row.and_then(|r| r.get(0));
    Ok(super::dashboard::apps_installed(apps.as_ref()))
}

/// A router's `requireInstalled`: PRECONDITION_FAILED with its message unless `app` is installed.
pub async fn require_app(ctx: &Ctx<'_>, app: &str, msg: &'static str) -> R<()> {
    if installed(ctx).await?.iter().any(|a| a == app) {
        Ok(())
    } else {
        Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg)))
    }
}

//! A product handle change (core `onHandleChange`, kind `product`): a 301 from the old path,
//! redirects that ended at the old path follow to the new one, a redirect from the new path is
//! dropped, and menu items linking the old handle follow it. [`plan`] checks everything TS
//! would trip on before the caller writes; [`apply`] writes.
use super::{exec_c, query_c, query_opt_c, R};
use crate::Ctx;
use serde_json::Value;

pub(super) struct Plan {
    from_path: String,
    target: String,
    live_path: String,
    /// Menus whose items change, with the renamed items.
    menus: Vec<(uuid::Uuid, Value)>,
}

/// `normaliseRedirectPath('/products/' + handle)` for handles it leaves alone apart from the
/// case: ASCII letters, digits and `-_.~`. Others (escapes, slashes, `?`/`#`, non-ASCII) are TS's.
#[cfg(test)]
fn product_path(handle: &str) -> Option<String> {
    kind_path("/products/", handle)
}

/// [`product_path`] for any kind's prefix (`/pages/` for `updatePage`).
fn kind_path(prefix: &str, handle: &str) -> Option<String> {
    let ok = !handle.is_empty() && handle.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.~".contains(&b));
    ok.then(|| format!("{prefix}{}", handle.to_ascii_lowercase()))
}

fn safe_numbers(v: &Value) -> bool {
    match v {
        Value::Number(n) => n.as_i64().is_some_and(|i| i.abs() <= (1 << 53)) || n.as_u64().is_some_and(|u| u <= (1 << 53)),
        Value::Array(a) => a.iter().all(safe_numbers),
        Value::Object(o) => o.values().all(safe_numbers),
        _ => true,
    }
}

/// `renameMenuTargets`; None when TS would throw (an item that is not an object, children that
/// are truthy but not a list).
#[cfg(test)]
fn rename(items: &Value, from: &str, to: &str, changed: &mut usize) -> Option<Value> {
    rename_kind(items, "product", from, to, changed)
}

fn rename_kind(items: &Value, kind: &str, from: &str, to: &str, changed: &mut usize) -> Option<Value> {
    let list = items.as_array()?;
    let mut out = Vec::with_capacity(list.len());
    for item in list {
        let o = item.as_object()?;
        let hit = o.get("type").and_then(Value::as_str) == Some(kind) && o.get("value").and_then(Value::as_str) == Some(from);
        let mut next = o.clone();
        if hit {
            *changed += 1;
            next.insert("value".into(), Value::String(to.into()));
        }
        let truthy = match o.get("children") {
            None | Some(Value::Null) | Some(Value::Bool(false)) => false,
            Some(Value::String(s)) => !s.is_empty(),
            Some(Value::Number(n)) => n.as_f64() != Some(0.0),
            Some(_) => true,
        };
        if truthy {
            let kids = rename_kind(o.get("children")?, kind, from, to, changed)?;
            next.insert("children".into(), kids);
        }
        out.push(Value::Object(next));
    }
    Some(Value::Array(out))
}

/// What a change from `old` to `new` writes; Ok(None) when nothing (same or blank handle);
/// Err(fallback) when TS would answer differently from what this port knows.
pub(super) async fn plan(ctx: &Ctx<'_>, old: &str, new: &str) -> R<Option<Plan>> {
    plan_kind(ctx, "product", "/products/", old, new).await
}

/// [`plan`] for `kind` (`product`, `collection`, `page`) under its path `prefix`.
pub(super) async fn plan_kind(ctx: &Ctx<'_>, kind: &str, prefix: &str, old: &str, new: &str) -> R<Option<Plan>> {
    if old.is_empty() || new.is_empty() || old == new {
        return Ok(None);
    }
    let fallback = |why: &str| super::Out::Fallback(format!("handle change: {why}"));
    let from_path = kind_path(prefix, old).ok_or_else(|| fallback("old handle needs TS's path rules"))?;
    let live_path = kind_path(prefix, new).ok_or_else(|| fallback("new handle"))?;
    // rust-api-ok: menus of one store (RLS), a settings-sized table
    let rows = query_c(ctx, r#"select "id", "items" from "navigation_menu""#, &[]).await?;
    let mut menus = Vec::new();
    for r in rows {
        let items: Value = r.get(1);
        let mut changed = 0;
        let renamed = rename_kind(&items, kind, old, new, &mut changed).ok_or_else(|| fallback("a menu TS cannot walk"))?;
        if changed > 0 {
            // JS reads numbers as doubles; keep to the ones that survive that unchanged.
            if !safe_numbers(&items) {
                return Err(fallback("menu numbers"));
            }
            menus.push((r.get(0), renamed));
        }
    }
    Ok(Some(Plan { target: format!("{prefix}{new}"), from_path, live_path, menus }))
}

pub(super) async fn apply(ctx: &Ctx<'_>, p: &Plan) -> R<()> {
    let now = super::edits::now_ms();
    exec_c(ctx, r#"delete from "url_redirect" where "url_redirect"."path" = $1"#, &[&p.live_path]).await?;
    exec_c(
        ctx,
        r#"update "url_redirect" set "target" = $1, "updated_at" = $2 where lower("url_redirect"."target") = $3"#,
        &[&p.target, &now, &p.from_path],
    )
    .await?;
    let existing = query_opt_c(ctx, r#"select "id" from "url_redirect" where "url_redirect"."path" = $1"#, &[&p.from_path]).await?;
    match existing {
        Some(r) => {
            let id: uuid::Uuid = r.get(0);
            exec_c(ctx, r#"update "url_redirect" set "target" = $1, "updated_at" = $2 where "url_redirect"."id" = $3"#, &[&p.target, &now, &id]).await?;
        }
        None => {
            exec_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "url_redirect" ("id", "store_id", "path", "target", "source") values ({}, $1, $2, $3, 'auto')"#,
                    super::writes::NEW_ID_SQL
                ),
                &[&ctx.scope.member.store_id, &p.from_path, &p.target],
            )
            .await?;
        }
    }
    if !p.menus.is_empty() {
        let ids: Vec<uuid::Uuid> = p.menus.iter().map(|(id, _)| *id).collect();
        let items: Vec<&Value> = p.menus.iter().map(|(_, v)| v).collect();
        exec_c(
            ctx,
            r#"update "navigation_menu" set "items" = u.items, "updated_at" = $3 from unnest($1::uuid[], $2::jsonb[]) as u(id, items) where "navigation_menu"."id" = u.id"#,
            &[&ids, &items, &now],
        )
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn renames_every_level() {
        let items = json!([
            { "type": "product", "value": "old", "children": [{ "type": "product", "value": "old" }, { "type": "page", "value": "old" }] },
            { "type": "collection", "value": "old", "children": [] },
        ]);
        let mut n = 0;
        let out = rename(&items, "old", "new", &mut n).unwrap();
        assert_eq!(n, 2);
        assert_eq!(out[0]["value"], "new");
        assert_eq!(out[0]["children"][0]["value"], "new");
        assert_eq!(out[0]["children"][1]["value"], "old");
        assert!(rename(&json!([{ "children": { "a": 1 } }]), "a", "b", &mut n).is_none());
        assert!(rename(&json!(["x"]), "a", "b", &mut n).is_none());
        assert_eq!(product_path("Old-Tee"), Some("/products/old-tee".into()));
        assert_eq!(product_path("t%C3%A9"), None);
    }
}

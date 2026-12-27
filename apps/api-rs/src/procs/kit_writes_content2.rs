//! Writes, content 2: plain database deletes in the content area — blog posts and empty blogs,
//! redirects, content entries and types, extra field definitions, empty Files folders,
//! Automations workflows, Growth campaign drafts and saved email templates. None of them
//! deletes a stored file or calls anyone. Upper-case ids hand back where TS compares raw text;
//! a refusal TS words from an unordered scan (several blockers) hands back.
use super::kit_writes_a::{back, parse_in, uuid_at, uuids_at};
use super::writes::record_change;
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};

fn ok_true() -> V {
    V::obj().set("ok", true).build()
}

fn raw_id(input: &Value, k: &str) -> R<String> {
    let s = input.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    if s.chars().any(|c| c.is_ascii_uppercase()) {
        return Err(back("upper-case id (TS compares the text)"));
    }
    Ok(s)
}

/// `blog.delete` (`deleteArticles`).
pub async fn blog_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_blog_delete"), &i)?;
    let ids = uuids_at(&input, "ids")?;
    exec_c(ctx, r#"delete from "article" where "article"."id" = any($1)"#, &[&ids]).await?;
    let out = ok_true();
    record_change(ctx, "blog.delete", &i, &out).await;
    Ok(out)
}

/// `blog.deleteBlog` (`deleteBlog`): only a blog with no posts (400 otherwise).
pub async fn blog_delete_blog(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_blog_delete_blog"), &i)?;
    let id = uuid_at(&input, "id")?;
    let n = query_c(ctx, r#"select count(*) from "article" where "article"."blog_id" = $1"#, &[&id]).await?;
    if n.first().map(|r| r.get::<_, i64>(0)).unwrap_or(0) > 0 {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "This blog still has posts. Move or delete them first")));
    }
    exec_c(ctx, r#"delete from "blog" where "blog"."id" = $1"#, &[&id]).await?;
    let out = ok_true();
    record_change(ctx, "blog.deleteBlog", &i, &out).await;
    Ok(out)
}

/// `redirects.delete` (`deleteRedirects`): how many went.
pub async fn redirects_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_redirects_delete"), &i)?;
    let ids = uuids_at(&input, "ids")?;
    let rows = query_c(ctx, r#"delete from "url_redirect" where "url_redirect"."id" = any($1) returning "id""#, &[&ids]).await?;
    let out = V::I(rows.len() as i64);
    record_change(ctx, "redirects.delete", &i, &out).await;
    Ok(out)
}

/// `metaobjects.deleteEntries` (`deleteEntries`): `{ deleted }`.
pub async fn mo_delete_entries(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_delete_entries"), &i)?;
    let ids = uuids_at(&input, "ids")?;
    let rows = query_c(ctx, r#"delete from "metaobject" where "metaobject"."id" = any($1) returning "id""#, &[&ids]).await?;
    let out = V::obj().set("deleted", rows.len() as i64).build();
    record_change(ctx, "metaobjects.deleteEntries", &i, &out).await;
    Ok(out)
}

/// `metaobjects.deleteDefinition` (`deleteDefinition`): refused while another type's field or an
/// extra field points at it; otherwise its entries and the type go.
pub async fn mo_delete_definition(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_delete_definition"), &i)?;
    let id = uuid_at(&input, "id")?;
    let text = raw_id(&input, "id")?;
    let defs = query_c(
        ctx,
        r#"select "name", jsonb_typeof("fields") = 'array' and exists (select 1 from jsonb_array_elements("fields") f where jsonb_typeof(f -> 'validations' -> 'metaobjectDefinitionId') = 'string' and f -> 'validations' ->> 'metaobjectDefinitionId' = $2)
             from "metaobject_definition" where "metaobject_definition"."id" <> $1"#,
        &[&id, &text],
    )
    .await?;
    let mut blocking: Vec<String> = defs.iter().filter(|r| r.get::<_, Option<bool>>(1) == Some(true)).map(|r| r.get(0)).collect();
    let fields = query_c(
        ctx,
        r#"select "name", "owner_type" from "metafield_definition" where "metafield_definition"."validations" ->> 'metaobjectDefinitionId' = $1"#,
        &[&text],
    )
    .await?;
    blocking.extend(fields.iter().map(|r| format!("{} extra field {}", r.get::<_, String>(1), r.get::<_, String>(0))));
    match blocking.len() {
        0 => {}
        1 => {
            return Err(Out::Err(
                RpcError::new("BAD_REQUEST", 400, format!("Still used by {}. Remove those fields first, then delete it", blocking[0])).with_data(json!({ "fieldErrors": {} })),
            ))
        }
        _ => return Err(back("several blockers (TS lists them in scan order)")),
    }
    exec_c(ctx, r#"delete from "metaobject" where "metaobject"."definition_id" = $1"#, &[&id]).await?;
    exec_c(ctx, r#"delete from "metaobject_definition" where "metaobject_definition"."id" = $1"#, &[&id]).await?;
    let out = ok_true();
    record_change(ctx, "metaobjects.deleteDefinition", &i, &out).await;
    Ok(out)
}

/// `metaobjects.deleteMetafieldDefinition` (`deleteMetafieldDefinition`): its values go too.
pub async fn mo_delete_metafield_definition(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_delete_metafield_definition"), &i)?;
    let id = uuid_at(&input, "id")?;
    exec_c(ctx, r#"delete from "metafield" where "metafield"."definition_id" = $1"#, &[&id]).await?;
    exec_c(ctx, r#"delete from "metafield_definition" where "metafield_definition"."id" = $1"#, &[&id]).await?;
    let out = ok_true();
    record_change(ctx, "metaobjects.deleteMetafieldDefinition", &i, &out).await;
    Ok(out)
}

/// `media.deleteFolder` (`deleteMediaFolder`): only an empty folder.
pub async fn media_delete_folder(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_media_delete_folder"), &i)?;
    let id = uuid_at(&input, "id")?;
    let held = query_c(ctx, r#"select count(*) from "media" where "media"."folder_id" = $1"#, &[&id]).await?;
    let files = held.first().map(|r| r.get::<_, i64>(0)).unwrap_or(0);
    if files > 0 {
        let msg = format!("This folder still holds {files} file{}. Move or delete them first.", if files == 1 { "" } else { "s" });
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "reason": "MEDIA_FOLDER_NOT_EMPTY" }))));
    }
    let row = query_opt_c(ctx, r#"delete from "media_folder" where "media_folder"."id" = $1 returning "id""#, &[&id]).await?;
    if row.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "This folder was not found").with_data(json!({ "reason": "MEDIA_FOLDER_NOT_FOUND" }))));
    }
    let out = ok_true();
    record_change(ctx, "media.deleteFolder", &i, &out).await;
    Ok(out)
}

/// `automations.delete` (`deleteWorkflow`): versions, runs and history cascade.
pub async fn automations_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_automations_id"), &i)?;
    let id = uuid_at(&input, "id")?;
    let row = query_opt_c(ctx, r#"select "origin" from "automation_workflow" where "automation_workflow"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Workflow not found"))) };
    if !ctx.scope.is_owner && row.get::<_, String>(0) == "growth" {
        return Err(back("growth workflow: also needs a marketing grant (TS checks)"));
    }
    exec_c(ctx, r#"delete from "automation_workflow" where "automation_workflow"."id" = $1"#, &[&id]).await?;
    let out = ok_true();
    record_change(ctx, "automations.delete", &i, &out).await;
    Ok(out)
}

/// `marketing.campaigns.delete` (`deleteCampaign`): false when gone, 409 while sending or sent.
pub async fn campaigns_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_automations_id"), &i)?;
    let id = uuid_at(&input, "id")?;
    let row = query_opt_c(ctx, r#"select "status" from "marketing_campaign" where "marketing_campaign"."id" = $1"#, &[&id]).await?;
    let out = match row {
        None => V::Bool(false),
        Some(r) => {
            let status: String = r.get(0);
            if status == "sending" || status == "sent" {
                return Err(Out::Err(RpcError::new("CONFLICT", 409, format!("A {status} campaign cannot be changed. Duplicate it to send again."))));
            }
            exec_c(ctx, r#"delete from "marketing_campaign" where "marketing_campaign"."id" = $1"#, &[&id]).await?;
            V::Bool(true)
        }
    };
    record_change(ctx, "marketing.campaigns.delete", &i, &out).await;
    Ok(out)
}

/// `marketing.emailTemplates.delete` (`deleteEmailTemplate`): whether a row went.
pub async fn email_templates_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_automations_id"), &i)?;
    let id = uuid_at(&input, "id")?;
    let rows = query_c(ctx, r#"delete from "marketing_email_template" where "marketing_email_template"."id" = $1 returning "id""#, &[&id]).await?;
    let out = V::Bool(!rows.is_empty());
    record_change(ctx, "marketing.emailTemplates.delete", &i, &out).await;
    Ok(out)
}

/// `themes.delete` (`deleteTheme`): never the live theme; the row only (no file is removed).
pub async fn themes_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_themes_delete"), &i)?;
    let id = uuid_at(&input, "id")?;
    let text = input.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    let row = query_opt_c(ctx, r#"select "role" from "theme" where "theme"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, format!("No theme {text}")))) };
    if row.get::<_, String>(0) == "main" {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "Publish another theme before deleting the live one")));
    }
    exec_c(ctx, r#"delete from "theme" where "theme"."id" = $1"#, &[&id]).await?;
    let out = ok_true();
    record_change(ctx, "themes.delete", &i, &out).await;
    Ok(out)
}

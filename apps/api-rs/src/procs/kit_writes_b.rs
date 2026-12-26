//! Writes, group B: content types and extra fields (metaobject / metafield definitions), theme
//! library odds and ends (packs, saved sections, alternate templates, drafts), two email
//! settings, a menu save, the online-store preferences and the redirects CSV import.
//! Same rules as group A (`kit_writes_a`): the procedure's own Zod program reads the input where
//! zod.ts can express it, the rest is checked here by hand and anything TS would refuse with
//! Zod's own message (or that needs a rule not copied) hands the call back before a row moves.
use super::kit_writes_a::{back, bad_request, is_uuid, js_space_ascii, now, ok_true, or_null, parse_in, s_at, to_json, uuid_at};
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

// ---- Text helpers ---------------------------------------------------------------------------

/// JS `String.prototype.trim`: Unicode White_Space without U+0085, plus U+FEFF.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `keyFromName`: NFKD, marks dropped, lower case, runs outside `[a-z0-9]` as one `_`, `_` off
/// both ends, `f_` before a key that does not start with a letter, at most 64, never empty.
fn key_from_name(name: &str) -> String {
    let mut base = String::new();
    let mut gap = false;
    for c in super::kit_writes_a::nfkd_no_marks(name).to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            base.push(c);
            gap = false;
        } else if !gap {
            base.push('_');
            gap = true;
        }
    }
    let base = base.trim_matches('_');
    let key = if base.starts_with(|c: char| c.is_ascii_lowercase()) { base.to_string() } else { format!("f_{base}") };
    let cut: String = key.chars().take(64).collect();
    let cut = cut.trim_end_matches('_');
    if cut.is_empty() { "field".into() } else { cut.to_string() }
}

/// `InvalidMetaobject` through `invalidToBadRequest`: 400 with the problems and no field errors.
fn invalid(problems: &[String]) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, problems.join(". ")).with_data(json!({ "fieldErrors": {} })))
}

/// `ThemeLibraryError` through `libraryErrors`.
fn theme_not_found(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// JS truthiness for a parsed value.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(_) => true,
    }
}

// ---- Content types: the field rules (`validate.ts` definitionProblems / ruleProblems) -------

fn is_real_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || !b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return false;
    }
    let (y, m, d): (i32, u32, u32) = (s[0..4].parse().unwrap_or(0), s[5..7].parse().unwrap_or(0), s[8..10].parse().unwrap_or(0));
    // Date.UTC reads years 0-99 as 1900-1999, so getUTCFullYear never matches them.
    y >= 100 && chrono::NaiveDate::from_ymd_opt(y, m, d).is_some()
}

fn kinds(k: &str) -> Vec<String> {
    konst!("metaobject_kinds")[k].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

fn rule_problems(name: &str, ty: &str, given: Option<&Value>) -> Vec<String> {
    let empty = Value::Object(Map::new());
    let rules = given.unwrap_or(&empty);
    let g = |k: &str| rules.get(k);
    let mut p = Vec::new();
    let numeric = ty == "number_integer" || ty == "number_decimal";
    if numeric && (g("min").is_some_and(Value::is_string) || g("max").is_some_and(Value::is_string)) {
        p.push(format!("{name}: number limits must be numbers"));
    }
    if ty == "date" {
        for bound in [g("min"), g("max")] {
            if let Some(b) = bound {
                if !b.as_str().is_some_and(is_real_date) {
                    p.push(format!("{name}: date limits must be dates"));
                }
            }
        }
    }
    if let (Some(a), Some(b)) = (g("min").and_then(Value::as_f64).filter(|_| g("min").is_some_and(Value::is_number)), g("max").and_then(Value::as_f64).filter(|_| g("max").is_some_and(Value::is_number))) {
        if a > b {
            p.push(format!("{name}: make the minimum smaller than the maximum"));
        }
    }
    if let (Some(a), Some(b)) = (g("minLength").and_then(Value::as_f64), g("maxLength").and_then(Value::as_f64)) {
        if a > b {
            p.push(format!("{name}: make the minimum length smaller than the maximum"));
        }
    }
    let choices = g("choices").and_then(Value::as_array);
    let has_choices = choices.is_some_and(|c| !c.is_empty());
    if has_choices && ty != "single_line_text" && ty != "choice" {
        p.push(format!("{name}: only short text and choice fields can have choices"));
    }
    if ty == "choice" && !has_choices {
        p.push(format!("{name}: add the choices to pick from, one per line"));
    }
    if let Some(c) = choices {
        let mut seen: Vec<&Value> = Vec::new();
        let mut dup = false;
        for x in c {
            if seen.contains(&x) {
                dup = true;
            }
            seen.push(x);
        }
        if dup {
            p.push(format!("{name}: each choice can be there only once"));
        }
    }
    let target = truthy(g("metaobjectDefinitionId"));
    if target && ty != "metaobject_reference" {
        p.push(format!("{name}: only an \"Another entry\" field can name a content type"));
    }
    if ty == "metaobject_reference" && !target {
        p.push(format!("{name}: pick which content type it links to"));
    }
    if truthy(g("currency")) && ty != "money" {
        p.push(format!("{name}: only money has a currency"));
    }
    if g("ratingMax").is_some() && ty != "rating" {
        p.push(format!("{name}: only a rating has a number of stars"));
    }
    let measure = truthy(g("measure"));
    if measure && ty != "measurement" {
        p.push(format!("{name}: only a measurement has a unit kind"));
    }
    if ty == "measurement" && !measure {
        p.push(format!("{name}: pick weight, length or volume"));
    }
    p.extend(group_problems(name, ty, rules));
    p
}

fn group_problems(name: &str, ty: &str, rules: &Value) -> Vec<String> {
    if ty != "group" {
        return if rules.get("subfields").is_some() { vec![format!("{name}: only a group has fields of its own")] } else { vec![] };
    }
    let subs = arr(rules, "subfields");
    if subs.is_empty() {
        return vec![format!("{name}: add at least one field to each row")];
    }
    let group = kinds("group");
    let mut p = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for sub in subs {
        let key = s_at(sub, "key").unwrap_or_default();
        if seen.contains(&key) {
            p.push(format!("{name}: two row fields use the key {key}"));
        }
        seen.push(key);
        let sty = s_at(sub, "type").unwrap_or_default();
        let sname = s_at(sub, "name").unwrap_or_default();
        if !group.iter().any(|g| g == sty) {
            p.push(format!("{name}: a row cannot hold {sname}'s kind of value"));
            continue;
        }
        p.extend(rule_problems(&format!("{name} › {sname}"), sty, sub.get("validations")));
    }
    p
}

fn definition_problems(fields: &[Value], display_name_key: Option<&str>) -> Vec<String> {
    let no_list = kinds("noList");
    let mut p = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for f in fields {
        let key = s_at(f, "key").unwrap_or_default();
        let name = s_at(f, "name").unwrap_or_default();
        let ty = s_at(f, "type").unwrap_or_default();
        if seen.contains(&key) {
            p.push(format!("Two fields use the key {key}"));
        }
        seen.push(key);
        if f.get("list") == Some(&Value::Bool(true)) && no_list.iter().any(|t| t == ty) {
            p.push(format!("{name} cannot be a list"));
        }
        p.extend(rule_problems(name, ty, f.get("validations")));
    }
    if let Some(k) = display_name_key.filter(|k| !k.is_empty()) {
        if !fields.iter().any(|f| s_at(f, "key") == Some(k)) {
            p.push("The display name must be one of the fields".into());
        }
    }
    p
}

/// `z.uuid()` inside the rules (zod.ts checks only that it is a string).
fn rules_uuids_ok(rules: Option<&Value>) -> bool {
    let Some(r) = rules else { return true };
    if let Some(id) = r.get("metaobjectDefinitionId") {
        if !id.as_str().is_some_and(is_uuid) {
            return false;
        }
    }
    arr(r, "subfields").iter().all(|s| rules_uuids_ok(s.get("validations")))
}

/// `checkDefinitionTargets`: one message per named content type that is not there.
async fn definition_targets(ctx: &Ctx<'_>, ids: Vec<String>) -> R<Vec<String>> {
    let mut unique: Vec<String> = Vec::new();
    for id in ids {
        if !unique.contains(&id) {
            unique.push(id);
        }
    }
    if unique.is_empty() {
        return Ok(vec![]);
    }
    let rows = query_c(ctx, r#"select "id"::text from "metaobject_definition" where "metaobject_definition"."id" = any($1::text[]::uuid[])"#, &[&unique]).await?;
    let have: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
    Ok(unique
        .iter()
        .filter(|id| !have.contains(id))
        .map(|_| "A field links to a content type that was deleted. Pick another one in that field".to_string())
        .collect())
}

/// `assertDefinitionValid`.
async fn definition_valid(ctx: &Ctx<'_>, write: &Value) -> R<()> {
    let fields = arr(write, "fields");
    let mut problems = definition_problems(fields, s_at(write, "displayNameKey"));
    if let Some(t) = s_at(write, "type").filter(|t| *t == "new") {
        problems.push(format!("The handle {t} is used by the admin. Pick a different handle"));
    }
    let ids = fields
        .iter()
        .filter_map(|f| f.get("validations").and_then(|v| v.get("metaobjectDefinitionId")).filter(|x| truthy(Some(x))).and_then(Value::as_str).map(String::from))
        .collect();
    problems.extend(definition_targets(ctx, ids).await?);
    if problems.is_empty() {
        Ok(())
    } else {
        Err(invalid(&problems))
    }
}

/// `uniqueDefinitionType`.
async fn unique_definition_type(ctx: &Ctx<'_>, base: &str, except: Option<&str>) -> R<String> {
    let key = key_from_name(base);
    let like = format!("{key}_%");
    let rows = query_c(ctx, r#"select "id"::text, "type" from "metaobject_definition" where ("metaobject_definition"."type" = $1 or "metaobject_definition"."type" ilike $2)"#, &[&key, &like]).await?;
    let mut taken: Vec<String> = vec!["new".into()];
    for r in &rows {
        let id: String = r.get(0);
        if Some(id.as_str()) != except {
            taken.push(r.get(1));
        }
    }
    if !taken.contains(&key) {
        return Ok(key);
    }
    let head: String = key.chars().take(60).collect();
    let mut n = 2;
    loop {
        let c = format!("{head}_{n}");
        if !taken.contains(&c) {
            return Ok(c);
        }
        n += 1;
    }
}

async fn type_clash(ctx: &Ctx<'_>, ty: &str) -> R<()> {
    if query_opt_c(ctx, r#"select "id" from "metaobject_definition" where "metaobject_definition"."type" = $1"#, &[&ty]).await?.is_some() {
        return Err(invalid(&[format!("Another content type already uses the handle {ty}. Pick a different handle")]));
    }
    Ok(())
}

fn fields_uuids_ok(write: &Value) -> bool {
    arr(write, "fields").iter().all(|f| rules_uuids_ok(f.get("validations")))
}

/// `createDefinition`.
async fn create_definition(ctx: &Ctx<'_>, write: &Value) -> R<V> {
    definition_valid(ctx, write).await?;
    if let Some(t) = s_at(write, "type") {
        type_clash(ctx, t).await?;
    }
    let ty = match s_at(write, "type") {
        Some(t) => t.to_string(),
        None => unique_definition_type(ctx, s_at(write, "name").unwrap_or_default(), None).await?,
    };
    let fields = write.get("fields").cloned().unwrap_or(json!([]));
    let display: Option<String> = match write.get("displayNameKey") {
        None => arr(write, "fields").first().and_then(|f| s_at(f, "key")).map(String::from),
        Some(v) => v.as_str().map(String::from),
    };
    let storefront = write.get("storefrontAccess").and_then(Value::as_bool).unwrap_or(true);
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let q = format!(r#"insert into "metaobject_definition" ("id", "store_id", "type", "name", "description", "display_name_key", "fields", "storefront_access") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7) returning "id"::text"#);
    let row = query_one_c(ctx, &q, &[&ctx.scope.member.store_id, &ty, &s_at(write, "name").unwrap_or_default(), &or_null(write, "description"), &display, &fields, &storefront]).await?;
    let id: String = row.get(0);
    Ok(V::obj().set("id", id).set("type", ty).build())
}

pub async fn mo_create_definition(ctx: &Ctx<'_>, i: In) -> R<V> {
    let write = parse_in(zprog!("in_mo_definition"), &i)?;
    if !fields_uuids_ok(&write) {
        return Err(back("input: a rule's content type is not a uuid (zod answers)"));
    }
    let out = create_definition(ctx, &write).await?;
    record_change(ctx, "metaobjects.createDefinition", &i, &out).await;
    Ok(out)
}

/// `metaobjects.fromPreset` (`createDefinitionFromPreset`).
pub async fn mo_from_preset(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_from_preset"), &i)?;
    let key = s_at(&input, "preset").unwrap_or_default();
    let preset = konst!("metaobject_presets").get(key).ok_or_else(|| back("unknown preset"))?;
    let name = s_at(&input, "name").map(js_trim).filter(|s| !s.is_empty()).unwrap_or_else(|| preset["name"].as_str().unwrap_or_default());
    let base = if name.chars().any(|c| c.is_ascii_alphanumeric()) { name } else { key };
    let ty = unique_definition_type(ctx, base, None).await?;
    let write = json!({
        "name": name,
        "description": preset["description"],
        "displayNameKey": preset["displayNameKey"],
        "fields": preset["fields"],
        "storefrontAccess": true,
        "type": ty,
    });
    let out = create_definition(ctx, &write).await?;
    record_change(ctx, "metaobjects.fromPreset", &i, &out).await;
    Ok(out)
}

// ---- Content types: what a field may change into once entries hold values -------------------

/// One value of `shapeOf`'s JSON, or None for a value whose JSON.stringify form is not copied.
fn leaf(v: Option<&Value>, or: Value) -> Option<Value> {
    match v {
        None | Some(Value::Null) => Some(or),
        Some(Value::String(s)) => Some(Value::String(s.clone())),
        Some(_) => None,
    }
}

/// `shapeOf(rules)` as a comparable value; None hands back (a shape TS would crash on or read
/// through JSON rules not copied here).
fn shape_of(rules: Option<&Value>) -> Option<Value> {
    let get = |k: &str| rules.and_then(|r| r.as_object()).and_then(|o| o.get(k));
    let subs = match get("subfields") {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(_) => return None,
    };
    let mut rows = Vec::new();
    for s in &subs {
        let o = s.as_object()?;
        let measure = o.get("validations").and_then(|v| v.as_object()).and_then(|v| v.get("measure"));
        rows.push(json!([leaf(o.get("key"), Value::Null)?, leaf(o.get("type"), Value::Null)?, leaf(measure, Value::Null)?]));
    }
    Some(json!([leaf(get("currency"), json!("INR"))?, leaf(get("measure"), Value::Null)?, rows]))
}

fn group_row_changed(before: Option<&Value>, after: Option<&Value>) -> Option<bool> {
    let subs = |r: Option<&Value>| -> Option<Vec<Value>> {
        match r.and_then(|r| r.as_object()).and_then(|o| o.get("subfields")) {
            None | Some(Value::Null) => Some(vec![]),
            Some(Value::Array(a)) => Some(a.clone()),
            Some(_) => None,
        }
    };
    let old = subs(before)?;
    for s in subs(after)? {
        let key = s.get("key")?;
        let Some(was) = old.iter().rev().find(|w| w.get("key") == Some(key)) else { continue };
        if was.get("type") != s.get("type") || shape_of(was.get("validations"))? != shape_of(s.get("validations"))? {
            return Some(true);
        }
    }
    Some(false)
}

fn entries(n: i64) -> String {
    if n == 1 {
        "1 entry".into()
    } else {
        format!("{n} entries")
    }
}

/// `storedFieldProblems` (no re-added key holds values: that case reads every saved value
/// through the field value rules, which are not copied, so it hands back).
async fn stored_field_problems(ctx: &Ctx<'_>, id: &uuid::Uuid, before: &[Value], after: &[Value]) -> R<Vec<String>> {
    if before.iter().any(|f| !f.is_object()) {
        return Err(back("stored field that is not an object (TS throws)"));
    }
    let rows = query_c(ctx, r#"select k.key, count(*)::int8 from "metaobject" inner join jsonb_object_keys("metaobject"."fields") as k(key) on true where "metaobject"."definition_id" = $1 group by k.key"#, &[id]).await?;
    let filled: HashMap<String, i64> = rows.iter().map(|r| (r.get(0), r.get(1))).collect();
    let mut problems = Vec::new();
    for field in after {
        let key = s_at(field, "key").unwrap_or_default();
        let n = filled.get(key).copied().unwrap_or(0);
        if n == 0 {
            continue;
        }
        let Some(was) = before.iter().rev().find(|f| s_at(f, "key") == Some(key)) else {
            return Err(back("a re-added field key holds values (value rules not copied)"));
        };
        let wty = was.get("type");
        let group = wty.and_then(Value::as_str) == Some("group");
        let shape_changed = if group {
            group_row_changed(was.get("validations"), field.get("validations")).ok_or_else(|| back("stored rules TS reads differently"))?
        } else {
            shape_of(was.get("validations")).ok_or_else(|| back("stored rules TS reads differently"))? != shape_of(field.get("validations")).ok_or_else(|| back("rules shape"))?
        };
        let changed = wty != field.get("type") || was.get("list") != field.get("list") || shape_changed;
        if changed {
            let name = s_at(field, "name").unwrap_or_default();
            problems.push(format!(
                "{name} already has values in {}, so what goes in it cannot change. Add a new field instead, or clear it in those entries first",
                entries(n)
            ));
        }
    }
    Ok(problems)
}

/// `metaobjects.updateDefinition`.
pub async fn mo_update_definition(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_update_definition"), &i)?;
    let id = uuid_at(&input, "id")?;
    let write = input.get("write").cloned().unwrap_or(Value::Null);
    if !fields_uuids_ok(&write) {
        return Err(back("input: a rule's content type is not a uuid (zod answers)"));
    }
    let cur = query_opt_c(
        ctx,
        r#"select "type", "display_name_key", "fields", (select count(*)::int8 from "metaobject" m where m."definition_id" = "metaobject_definition"."id") from "metaobject_definition" where "metaobject_definition"."id" = $1"#,
        &[&id],
    )
    .await?;
    let Some(cur) = cur else {
        return Err(invalid(&["This content type was deleted. Go back to Content types and open another".into()]));
    };
    let (cur_type, cur_display, cur_fields, count): (String, Option<String>, Value, i64) = (cur.get(0), cur.get(1), cur.get(2), cur.get(3));
    definition_valid(ctx, &write).await?;
    let before = cur_fields.as_array().cloned().ok_or_else(|| back("stored fields not a list (TS throws)"))?;
    let changes = stored_field_problems(ctx, &id, &before, arr(&write, "fields")).await?;
    if !changes.is_empty() {
        return Err(invalid(&changes));
    }
    let mut ty = cur_type.clone();
    if let Some(t) = s_at(&write, "type").filter(|t| *t != cur_type) {
        if count > 0 {
            return Err(invalid(&["The handle cannot change once the content type has entries. Make a new content type instead".into()]));
        }
        type_clash(ctx, t).await?;
        ty = t.to_string();
    }
    let display: Option<String> = match write.get("displayNameKey") {
        None => cur_display,
        Some(v) => v.as_str().map(String::from),
    };
    let fields = write.get("fields").cloned().unwrap_or(json!([]));
    let storefront = write.get("storefrontAccess").and_then(Value::as_bool).unwrap_or(true);
    exec_c(
        ctx,
        r#"update "metaobject_definition" set "type" = $1, "name" = $2, "description" = $3, "display_name_key" = $4, "fields" = $5, "storefront_access" = $6, "updated_at" = $7 where "metaobject_definition"."id" = $8"#,
        &[&ty, &s_at(&write, "name").unwrap_or_default(), &or_null(&write, "description"), &display, &fields, &storefront, &now(), &id],
    )
    .await?;
    let out = V::obj().set("type", ty).build();
    record_change(ctx, "metaobjects.updateDefinition", &i, &out).await;
    Ok(out)
}

// ---- Extra fields (metafield definitions) --------------------------------------------------

/// `assertMetafieldRules`.
async fn metafield_rules(ctx: &Ctx<'_>, write: &Value) -> R<()> {
    let name = s_at(write, "name").unwrap_or_default();
    let ty = s_at(write, "type").unwrap_or_default();
    let mut problems = rule_problems(name, ty, write.get("validations"));
    if write.get("list") == Some(&Value::Bool(true)) && kinds("noList").iter().any(|t| t == ty) {
        problems.push(format!("{name} cannot be a list"));
    }
    if let Some(id) = write.get("validations").and_then(|v| v.get("metaobjectDefinitionId")).filter(|x| truthy(Some(x))).and_then(Value::as_str) {
        problems.extend(definition_targets(ctx, vec![id.to_string()]).await?);
    }
    if problems.is_empty() {
        Ok(())
    } else {
        Err(invalid(&problems))
    }
}

/// `canFilterBy`.
fn can_filter(write: &Value) -> bool {
    s_at(write, "ownerType") == Some("product") && kinds("filterable").iter().any(|t| Some(t.as_str()) == s_at(write, "type"))
}

/// `storefrontAccessFor`.
fn storefront_for(write: &Value) -> bool {
    let private = kinds("private").iter().any(|t| Some(t.as_str()) == s_at(write, "ownerType"));
    !private && write.get("storefrontAccess").and_then(Value::as_bool).unwrap_or(true)
}

pub async fn mo_create_metafield_definition(ctx: &Ctx<'_>, i: In) -> R<V> {
    let write = parse_in(zprog!("in_mo_metafield_definition"), &i)?;
    if !rules_uuids_ok(write.get("validations")) {
        return Err(back("input: a rule's content type is not a uuid (zod answers)"));
    }
    metafield_rules(ctx, &write).await?;
    let key = match s_at(&write, "key") {
        Some(k) => k.to_string(),
        None => key_from_name(s_at(&write, "name").unwrap_or_default()),
    };
    let owner = s_at(&write, "ownerType").unwrap_or_default();
    let ns = s_at(&write, "namespace").unwrap_or("custom");
    let clash = query_opt_c(
        ctx,
        r#"select "id" from "metafield_definition" where ("metafield_definition"."owner_type" = $1 and "metafield_definition"."namespace" = $2 and "metafield_definition"."key" = $3)"#,
        &[&owner, &ns, &key],
    )
    .await?;
    if clash.is_some() {
        return Err(invalid(&[format!("{ns}.{key} is already defined")]));
    }
    let last = query_one_c(ctx, r#"select coalesce(max("position"), -1)::int from "metafield_definition" where "metafield_definition"."owner_type" = $1"#, &[&owner]).await?;
    let position: i32 = last.get::<_, i32>(0) + 1;
    let filterable = write.get("filterable").and_then(Value::as_bool).unwrap_or(false) && can_filter(&write);
    let validations = write.get("validations").cloned().unwrap_or(json!({}));
    let list = write.get("list").and_then(Value::as_bool).unwrap_or(false);
    let q = format!(
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        r#"insert into "metafield_definition" ("id", "store_id", "owner_type", "namespace", "key", "name", "description", "type", "list", "validations", "storefront_access", "filterable", "position") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning "id"::text"#
    );
    let row = query_one_c(
        ctx,
        &q,
        &[&ctx.scope.member.store_id, &owner, &ns, &key, &s_at(&write, "name").unwrap_or_default(), &or_null(&write, "description"), &s_at(&write, "type").unwrap_or_default(), &list, &validations, &storefront_for(&write), &filterable, &position],
    )
    .await?;
    let id: String = row.get(0);
    let out = V::obj().set("id", id).set("key", key).build();
    record_change(ctx, "metaobjects.createMetafieldDefinition", &i, &out).await;
    Ok(out)
}

pub async fn mo_update_metafield_definition(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_update_metafield_definition"), &i)?;
    let id = uuid_at(&input, "id")?;
    let write = input.get("write").cloned().unwrap_or(Value::Null);
    if !rules_uuids_ok(write.get("validations")) {
        return Err(back("input: a rule's content type is not a uuid (zod answers)"));
    }
    let cur = query_opt_c(ctx, r#"select "owner_type", "type", "list", "key", "namespace", "filterable" from "metafield_definition" where "metafield_definition"."id" = $1"#, &[&id]).await?;
    let Some(cur) = cur else {
        return Err(invalid(&["This extra field was deleted. Reload the page to see the current list".into()]));
    };
    let (owner, ty, list, key, ns, filterable): (String, String, bool, String, String, bool) = (cur.get(0), cur.get(1), cur.get(2), cur.get(3), cur.get(4), cur.get(5));
    let key_changed = s_at(&write, "key").is_some_and(|k| !k.is_empty() && k != key);
    if s_at(&write, "ownerType") != Some(owner.as_str())
        || s_at(&write, "type") != Some(ty.as_str())
        || write.get("list").and_then(Value::as_bool) != Some(list)
        || key_changed
        || s_at(&write, "namespace") != Some(ns.as_str())
    {
        return Err(invalid(&["The key and type of an extra field cannot change after it is made. Make a new extra field instead".into()]));
    }
    metafield_rules(ctx, &write).await?;
    let next_filter = write.get("filterable").and_then(Value::as_bool).unwrap_or(filterable) && can_filter(&write);
    let validations = write.get("validations").cloned().unwrap_or(json!({}));
    exec_c(
        ctx,
        r#"update "metafield_definition" set "name" = $1, "description" = $2, "validations" = $3, "storefront_access" = $4, "filterable" = $5, "updated_at" = $6 where "metafield_definition"."id" = $7"#,
        &[&s_at(&write, "name").unwrap_or_default(), &or_null(&write, "description"), &validations, &storefront_for(&write), &next_filter, &now(), &id],
    )
    .await?;
    let out = ok_true();
    record_change(ctx, "metaobjects.updateMetafieldDefinition", &i, &out).await;
    Ok(out)
}

pub async fn mo_reorder(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_reorder"), &i)?;
    let owner = s_at(&input, "ownerType").unwrap_or_default().to_string();
    let ids = super::kit_writes_a::uuids_at(&input, "ids")?;
    for (pos, id) in ids.iter().enumerate() {
        let pos = pos as i32;
        exec_c(
            ctx,
            r#"update "metafield_definition" set "position" = $1 where ("metafield_definition"."id" = $2 and "metafield_definition"."owner_type" = $3)"#,
            &[&pos, id, &owner],
        )
        .await?;
    }
    let out = ok_true();
    record_change(ctx, "metaobjects.reorderMetafieldDefinitions", &i, &out).await;
    Ok(out)
}

// ---- Themes ---------------------------------------------------------------------------------

async fn theme_exists(ctx: &Ctx<'_>, raw_id: &str, id: &uuid::Uuid) -> R<()> {
    if query_opt_c(ctx, r#"select "id" from "theme" where "theme"."id" = $1"#, &[id]).await?.is_none() {
        return Err(theme_not_found(format!("No theme {raw_id}")));
    }
    Ok(())
}

/// `themes.setPacks` (`saveThemePacks`): the theme's own list, deduplicated.
pub async fn themes_set_packs(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_themes_set_packs"), &i)?;
    let id = uuid_at(&input, "id")?;
    theme_exists(ctx, s_at(&input, "id").unwrap_or_default(), &id).await?;
    let mut packs: Vec<Value> = Vec::new();
    for p in arr(&input, "packs") {
        if !packs.contains(p) {
            packs.push(p.clone());
        }
    }
    let list = Value::Array(packs);
    let row = query_opt_c(ctx, r#"update "theme" set "settings" = jsonb_set("theme"."settings", '{themePacks}'::text[], $1::jsonb, true) where "theme"."id" = $2 returning "settings""#, &[&list, &id]).await?;
    let Some(row) = row else { return Err(theme_not_found(format!("No theme {}", s_at(&input, "id").unwrap_or_default()))) };
    let settings: Option<Value> = row.get(0);
    // parseOwnThemePacks(row.settings) ?? []
    let ids = ["zero-drift", "blocks"];
    let mut out: Vec<V> = Vec::new();
    if let Some(a) = settings.as_ref().filter(|s| s.is_object() || s.is_array()).and_then(|s| s.get("themePacks")).and_then(Value::as_array) {
        let mut seen: Vec<&str> = Vec::new();
        for p in a.iter().filter_map(Value::as_str) {
            if ids.contains(&p) && !seen.contains(&p) {
                seen.push(p);
                out.push(V::S(p.into()));
            }
        }
    }
    let out = V::A(out);
    record_change(ctx, "themes.setPacks", &i, &out).await;
    Ok(out)
}

/// `isStoredBlock`.
fn is_stored_block(v: &Value) -> bool {
    v.get("type").is_some_and(Value::is_string) && matches!(v.get("props"), Some(Value::Object(p)) if p.get("id").is_some_and(Value::is_string))
}

/// `themes.customSections.rename` (`renameCustomSection`).
pub async fn themes_section_rename(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_themes_section_rename"), &i)?;
    let id = s_at(&input, "id").unwrap_or_default().to_string();
    if !is_uuid(&id) {
        return Err(back("input: id not a uuid"));
    }
    let name = js_trim(s_at(&input, "name").unwrap_or_default());
    if name.is_empty() {
        return Err(bad_request("Give the section a name"));
    }
    if len16(name) > 60 && name.chars().any(|c| c as u32 > 0xFFFF) {
        return Err(back("section name cut inside a surrogate pair"));
    }
    let short: String = name.chars().take(60).collect();
    let row = query_opt_c(ctx, r#"select "preferences" -> 'customSections' from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let list: Vec<Value> = raw
        .as_array()
        .map(|xs| xs.iter().filter(|s| s.get("id").is_some_and(Value::is_string) && s.get("name").is_some_and(Value::is_string) && s.get("block").is_some_and(is_stored_block)).cloned().collect())
        .unwrap_or_default();
    if !list.iter().any(|s| s_at(s, "id") == Some(id.as_str())) {
        return Err(theme_not_found("That section is no longer saved"));
    }
    let next: Vec<Value> = list
        .into_iter()
        .map(|mut s| {
            if s_at(&s, "id") == Some(id.as_str()) {
                s["name"] = Value::String(short.clone());
            }
            s
        })
        .collect();
    let next = Value::Array(next);
    exec_c(
        ctx,
        r#"update "store" set "preferences" = jsonb_set(coalesce("store"."preferences", '{}'::jsonb), '{customSections}', $1::jsonb, true) where "store"."id" = $2"#,
        &[&next, &ctx.scope.member.store_id],
    )
    .await?;
    let out = ok_true();
    record_change(ctx, "themes.customSections.rename", &i, &out).await;
    Ok(out)
}

const ALTERNATE_TABLES: [&str; 5] = ["product", "collection", "page", "blog", "article"];

/// `themes.templates.rename` (`renameTemplateAlternate` + `reassignTemplate`).
pub async fn themes_template_rename(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_themes_template_rename"), &i)?;
    let theme = uuid_at(&input, "themeId")?;
    let kind = s_at(&input, "template").unwrap_or_default();
    let Some(table) = ALTERNATE_TABLES.iter().find(|t| **t == kind) else { return Err(back("template kind")) };
    let (from, to) = (s_at(&input, "from").unwrap_or_default(), s_at(&input, "to").unwrap_or_default());
    if from.is_empty() {
        return Err(bad_request("The default template cannot be renamed"));
    }
    if to.is_empty() {
        return Err(bad_request("Give the template a name"));
    }
    let moved: i64 = if to == from {
        0
    } else {
        let find = r#"select "id" from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."template" = $2 and "theme_template"."suffix" = $3)"#;
        if query_opt_c(ctx, find, &[&theme, &kind, &from]).await?.is_none() {
            return Err(theme_not_found("That template no longer exists"));
        }
        if query_opt_c(ctx, find, &[&theme, &kind, &to]).await?.is_some() {
            return Err(bad_request("A template with that name already exists"));
        }
        exec_c(
            ctx,
            r#"update "theme_template" set "suffix" = $1, "updated_at" = $2 where ("theme_template"."theme_id" = $3 and "theme_template"."template" = $4 and "theme_template"."suffix" = $5)"#,
            &[&to, &now(), &theme, &kind, &from],
        )
        .await?;
        // rust-api-ok: the table is one of five fixed names
        let q = format!(r#"update "{table}" set "template_suffix" = $1 where "{table}"."template_suffix" = $2 returning "id""#);
        query_c(ctx, &q, &[&to, &from]).await?.len() as i64
    };
    let out = V::obj().set("moved", moved).build();
    record_change(ctx, "themes.templates.rename", &i, &out).await;
    Ok(out)
}

/// `themes.templates.discard` (`discardTemplateDrafts`).
pub async fn themes_templates_discard(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let raw = i.uuid("themeId")?;
    if !is_uuid(&raw) {
        return Err(back("input: themeId not a uuid"));
    }
    let theme: uuid::Uuid = raw.parse().map_err(|_| back("input: themeId"))?;
    exec_c(ctx, r#"update "theme_template" set "draft" = null where ("theme_template"."theme_id" = $1 and "theme_template"."draft" is not null)"#, &[&theme]).await?;
    let out = ok_true();
    record_change(ctx, "themes.templates.discard", &i, &out).await;
    Ok(out)
}

/// `parseTemplateData`.
fn template_data(v: &Value) -> Option<Value> {
    if !(v.is_object() || v.is_array()) {
        return None;
    }
    let content = v.get("content")?.as_array()?;
    let sections: Vec<Value> = content
        .iter()
        .filter(|s| s.get("type").is_some_and(Value::is_string) && s.get("props").and_then(|p| if p.is_object() { p.get("id") } else { None }).is_some_and(Value::is_string))
        .cloned()
        .collect();
    let root = match v.get("root") {
        Some(r) if r.is_object() || r.is_array() => r.clone(),
        _ => json!({ "props": {} }),
    };
    Some(json!({ "root": root, "content": sections }))
}

/// `themes.versions.putBack` (`putBackDrafts`).
pub async fn themes_put_back(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_themes_put_back"), &i)?;
    let theme = uuid_at(&input, "themeId")?;
    let when = now();
    for r in arr(&input, "replaced") {
        let (template, suffix) = (s_at(r, "template").unwrap_or_default(), s_at(r, "suffix").unwrap_or_default());
        if r.get("created") == Some(&Value::Bool(true)) {
            exec_c(ctx, r#"delete from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."template" = $2 and "theme_template"."suffix" = $3)"#, &[&theme, &template, &suffix]).await?;
        } else {
            let draft: Option<Value> = match r.get("draft") {
                Some(Value::Null) => None,
                Some(d) => template_data(d),
                None => None,
            };
            exec_c(
                ctx,
                r#"update "theme_template" set "draft" = $1, "updated_at" = $2 where ("theme_template"."theme_id" = $3 and "theme_template"."template" = $4 and "theme_template"."suffix" = $5)"#,
                &[&draft, &when, &theme, &template, &suffix],
            )
            .await?;
        }
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "themes.versions.putBack", &i, &out).await;
    Ok(out)
}

/// `themes.code.discard` (`discardCodeDrafts`): only an imported theme keeps code drafts.
pub async fn themes_code_discard(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let raw = i.uuid("themeId")?;
    if !is_uuid(&raw) {
        return Err(back("input: themeId not a uuid"));
    }
    let path = i.opt_raw_str("path", 300)?;
    if path.as_deref().is_some_and(|p| p.is_empty() || len16(p) > 300) {
        return Err(back("input: path length (zod answers)"));
    }
    let theme: uuid::Uuid = raw.parse().map_err(|_| back("input: themeId"))?;
    theme_exists(ctx, &raw, &theme).await?;
    let imported = query_opt_c(ctx, r#"select "theme_id" from "theme_import" where "theme_import"."theme_id" = $1"#, &[&theme]).await?.is_some();
    let n: i64 = if !imported {
        0
    } else {
        match &path {
            Some(p) => query_c(ctx, r#"update "theme_file" set "draft_body" = null where ("theme_file"."theme_id" = $1 and "theme_file"."draft_body" is not null and "theme_file"."path" = $2) returning "id""#, &[&theme, p]).await?.len() as i64,
            None => query_c(ctx, r#"update "theme_file" set "draft_body" = null where ("theme_file"."theme_id" = $1 and "theme_file"."draft_body" is not null) returning "id""#, &[&theme]).await?.len() as i64,
        }
    };
    let out = V::obj().set("discarded", n).build();
    record_change(ctx, "themes.code.discard", &i, &out).await;
    Ok(out)
}

// ---- Email settings -------------------------------------------------------------------------

/// `notifications.resetDesign`: the saved design goes, the built-in email is back.
pub async fn notifications_reset_design(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.opt_raw_str("id", 200)?.ok_or_else(|| back("input: id"))?;
    // The keys of consts/email_designs.json are exactly the ids `designId` lets through.
    let Some(entry) = konst!("email_designs").get(&id) else {
        return Err(back("not a designable email (zod answers)"));
    };
    exec_c(ctx, r#"delete from "email_template_design" where ("email_template_design"."store_id" = $1 and "email_template_design"."template" = $2)"#, &[&ctx.scope.member.store_id, &id]).await?;
    let out = V::obj()
        .set("design", V::Null)
        .set("defaultDesign", V::J(entry["defaultDesign"].clone()))
        .set("slots", V::J(entry["slots"].clone()))
        .set("variables", V::J(entry["variables"].clone()))
        .build();
    record_change(ctx, "notifications.resetDesign", &i, &out).await;
    Ok(out)
}

/// `notifications.allowSuppressedEmail` (`allowEmailAgain`).
pub async fn notifications_allow_email(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_notifications_allow_email"), &i)?;
    let email = s_at(&input, "email").unwrap_or_default();
    if !email.is_ascii() {
        return Err(back("non-ASCII email (JS lower-casing)"));
    }
    let email = email.trim_matches(js_space_ascii).to_ascii_lowercase();
    let by = ctx.session.email.clone();
    let rows = query_c(
        ctx,
        r#"update "email_suppression" set "cleared_at" = $1, "cleared_by" = $2 where ("email_suppression"."email" = $3 and "email_suppression"."cleared_at" is null) returning "id""#,
        &[&now(), &by, &email],
    )
    .await?;
    let out = V::obj().set("allowed", !rows.is_empty()).build();
    record_change(ctx, "notifications.allowSuppressedEmail", &i, &out).await;
    Ok(out)
}

// ---- Menus ----------------------------------------------------------------------------------

/// One menu item through `NavigationItemSchema` (its fields and superRefine), Zod's output.
fn nav_item(v: &Value, ids: &mut Vec<String>, level: usize, count: &mut usize) -> Option<Value> {
    let o = v.as_object()?;
    *count += 1;
    let id = o.get("id")?.as_str()?;
    if id.is_empty() || len16(id) > 64 || ids.iter().any(|x| x == id) {
        return None;
    }
    ids.push(id.to_string());
    let title = js_trim(o.get("title")?.as_str()?);
    if title.is_empty() || len16(title) > 120 {
        return None;
    }
    let ty = o.get("type")?.as_str()?;
    const TYPES: [&str; 10] = ["home", "collection", "collections", "product", "page", "blog", "article", "policy", "search", "url"];
    if !TYPES.contains(&ty) {
        return None;
    }
    let value = match o.get("value") {
        None => None,
        Some(Value::String(s)) => {
            let t = js_trim(s);
            if len16(t) > 500 {
                return None;
            }
            Some(t.to_string())
        }
        Some(_) => return None,
    };
    let children = match o.get("children") {
        None => None,
        Some(Value::Array(a)) => {
            if a.len() > 100 || (!a.is_empty() && level >= 3) {
                return None;
            }
            let mut out = Vec::new();
            for c in a {
                out.push(nav_item(c, ids, level + 1, count)?);
            }
            Some(out)
        }
        Some(_) => return None,
    };
    // valueProblem
    if !["home", "search", "collections"].contains(&ty) {
        let val = value.as_deref().unwrap_or("");
        if val.is_empty() {
            return None;
        }
        if ty == "article" {
            let mut parts = val.splitn(2, '/');
            let (a, b) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
            let ok = |s: &str| !s.is_empty() && !s.chars().any(|c| c == '/' || c.is_whitespace() || c == '\u{feff}');
            if !(ok(a) && ok(b)) || !val.is_ascii() {
                return None;
            }
        }
        if ty == "policy" && !["refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information"].contains(&val) {
            return None;
        }
        if ty == "url" {
            let bare: String = val.chars().filter(|c| *c as u32 > 0x20).collect::<String>().to_lowercase();
            if ["javascript:", "data:", "vbscript:"].iter().any(|p| bare.starts_with(p)) {
                return None;
            }
        }
    }
    let mut out = Map::new();
    out.insert("id".into(), json!(id));
    out.insert("title".into(), json!(title));
    out.insert("type".into(), json!(ty));
    if let Some(v) = value {
        out.insert("value".into(), json!(v));
    }
    if let Some(c) = children {
        out.insert("children".into(), Value::Array(c));
    }
    Some(Value::Object(out))
}

/// `navigation.save` (`saveMenu`): every rule of the input checked here; any refusal hands back.
pub async fn navigation_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    let o = raw.as_object().ok_or_else(|| back("input: not an object"))?;
    let id = match o.get("id") {
        None => None,
        Some(Value::String(s)) if is_uuid(s) => Some(s.parse::<uuid::Uuid>().map_err(|_| back("input: id"))?),
        Some(_) => return Err(back("input: id (zod answers)")),
    };
    let title = o.get("title").and_then(Value::as_str).map(js_trim).filter(|t| !t.is_empty() && len16(t) <= 120).ok_or_else(|| back("input: title (zod answers)"))?;
    let handle = o.get("handle").and_then(Value::as_str).map(js_trim).ok_or_else(|| back("input: handle"))?;
    let handle_ok = !handle.is_empty() && handle.split('-').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
    if !handle_ok {
        return Err(back("input: handle (zod answers)"));
    }
    let list = o.get("items").and_then(Value::as_array).ok_or_else(|| back("input: items"))?;
    let mut ids = Vec::new();
    let mut count = 0;
    let mut items = Vec::new();
    for it in list {
        items.push(nav_item(it, &mut ids, 1, &mut count).ok_or_else(|| back("input: a menu item (zod answers)"))?);
    }
    if count > 100 {
        return Err(back("input: too many items (zod answers)"));
    }
    let items = Value::Array(items);
    let cols = returning_list(ctx, "navigation_menu").await?;
    let row = match id {
        Some(id) => {
            // rust-api-ok: the returning list is a fixed fragment
            let q = format!(r#"update "navigation_menu" set "title" = $1, "handle" = $2, "items" = $3, "updated_at" = $4 where "navigation_menu"."id" = $5 returning {cols}"#);
            query_opt_c(ctx, &q, &[&title, &handle, &items, &now(), &id]).await?
        }
        None => {
            // rust-api-ok: NEW_ID_SQL and the returning list are fixed fragments
            let q = format!(r#"insert into "navigation_menu" ("id", "store_id", "title", "handle", "items") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning {cols}"#);
            query_opt_c(ctx, &q, &[&ctx.scope.member.store_id, &title, &handle, &items]).await?
        }
    };
    let out = row.as_ref().map(row_v).unwrap_or(V::Null);
    record_change(ctx, "navigation.save", &i, &out).await;
    Ok(out)
}

// ---- Online-store preferences ---------------------------------------------------------------

/// `store.updatePreferences`: the whole form through `StorePreferencesSchema`, the owner-only
/// switch kept for anyone else, merged over what is stored.
pub async fn store_update_preferences(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::store_prefs::preferences_input(i.raw()).ok_or_else(|| back("input: a preference zod refuses (TS answers)"))?;
    let mut next = to_json(&input);
    if !ctx.scope.is_owner {
        let row = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
        let raw: Option<Value> = row.and_then(|r| r.get(0));
        let stored = to_json(&super::store_prefs::preferences_of(raw.as_ref()));
        next["delivery"]["honoProduct"] = stored["delivery"]["honoProduct"].clone();
    }
    if let Some(o) = next.as_object_mut() {
        o.remove("customSections");
        o.remove("searchSynonyms");
    }
    let row = query_opt_c(
        ctx,
        r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || $1::jsonb where "store"."id" = $2 returning "preferences""#,
        &[&next, &ctx.scope.member.store_id],
    )
    .await?;
    let saved: Option<Value> = row.and_then(|r| r.get(0));
    let out = super::store_prefs::preferences_of(saved.as_ref());
    record_change(ctx, "store.updatePreferences", &i, &out).await;
    Ok(out)
}

// ---- Redirects CSV --------------------------------------------------------------------------

struct CsvRow {
    line: i64,
    cells: Vec<String>,
}

/// `csvRows` on ASCII text (indices are bytes, which match UTF-16 units there).
fn csv_rows(text: &str) -> Vec<CsvRow> {
    let src = text.as_bytes();
    let mut rows = Vec::new();
    let mut cells: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut line = 1i64;
    let mut start = 1i64;
    let end = |cells: &mut Vec<String>, field: &mut String, rows: &mut Vec<CsvRow>, start: i64| {
        cells.push(std::mem::take(field));
        if cells.iter().any(|c| !c.trim_matches(js_space_ascii).is_empty()) {
            rows.push(CsvRow { line: start, cells: std::mem::take(cells) });
        } else {
            cells.clear();
        }
    };
    let mut i = 0;
    while i < src.len() {
        let ch = src[i] as char;
        if ch == '"' && quoted && src.get(i + 1) == Some(&b'"') {
            field.push('"');
            i += 1;
        } else if ch == '"' {
            quoted = !quoted;
        } else if ch == ',' && !quoted {
            cells.push(std::mem::take(&mut field));
        } else if (ch == '\n' || ch == '\r') && !quoted {
            if ch == '\r' && src.get(i + 1) == Some(&b'\n') {
                i += 1;
            }
            end(&mut cells, &mut field, &mut rows, start);
            line += 1;
            start = line;
        } else {
            if ch == '\n' {
                line += 1;
            }
            field.push(ch);
        }
        i += 1;
    }
    if !field.is_empty() || !cells.is_empty() {
        end(&mut cells, &mut field, &mut rows, start);
    }
    rows
}

fn is_header(row: &[String]) -> bool {
    static A: std::sync::OnceLock<(regex::Regex, regex::Regex)> = std::sync::OnceLock::new();
    let (from, to) = A.get_or_init(|| {
        (
            regex::Regex::new(r"(?i)redirect\s*from|^path$|^from$").expect("re"),
            regex::Regex::new(r"(?i)redirect\s*to|^target$|^to$").expect("re"),
        )
    });
    let c0 = row.first().map(|c| c.trim_matches(js_space_ascii)).unwrap_or("");
    let c1 = row.get(1).map(|c| c.trim_matches(js_space_ascii)).unwrap_or("");
    from.is_match(c0) && to.is_match(c1)
}

struct Parsed {
    line: i64,
    path: String,
    target: String,
}

/// `parseRedirectsCsv`; Err hands back (a row TS reads through Zod's own messages or URL rules).
fn parse_csv(text: &str) -> Result<(Vec<Parsed>, Vec<(i64, String)>), Out> {
    let table = csv_rows(text);
    let mut problems: Vec<(i64, String)> = Vec::new();
    let mut by_path: Vec<Parsed> = Vec::new();
    let start = if table.first().is_some_and(|r| is_header(&r.cells)) { 1 } else { 0 };
    let mut counted = 0;
    for r in table.iter().skip(start) {
        let line = r.line;
        if r.cells.iter().all(|c| c.trim_matches(js_space_ascii).is_empty()) {
            continue;
        }
        counted += 1;
        if counted > 5000 {
            problems.push((line, "Only 5000 redirects fit in one file".into()));
            break;
        }
        let c1 = r.cells.get(1).map(|c| c.trim_matches(js_space_ascii)).unwrap_or("");
        if r.cells.len() < 2 || c1.is_empty() {
            problems.push((line, "Needs two columns: Redirect from, Redirect to".into()));
            continue;
        }
        let p0 = r.cells[0].trim_matches(js_space_ascii);
        if p0.is_empty() || p0.len() > 500 || c1.len() > 2000 {
            return Err(back("csv row: Zod length message"));
        }
        if super::kit_writes_a::is_http(c1) {
            return Err(back("csv row: absolute URL target (new URL)"));
        }
        let path = super::kit_writes_a::norm_path(p0).ok_or_else(|| back("csv row: path needs TS's URL rules"))?;
        let target = if c1.starts_with('/') { c1.to_string() } else { format!("/{c1}") };
        let path_err = super::kit_writes_a::path_error(&path);
        let target_err = if target.len() > 2000 {
            Some("Target is too long")
        } else if target.chars().any(js_space_ascii) {
            Some("Paths cannot contain spaces")
        } else {
            None
        };
        let self_loop = if target_err.is_none() {
            super::kit_writes_a::norm_path(&target).ok_or_else(|| back("csv row: target needs TS's URL rules"))? == path
        } else {
            false
        };
        if let Some(e) = path_err.or(target_err).or(self_loop.then_some("A path cannot redirect to itself")) {
            problems.push((line, e.into()));
            continue;
        }
        if let Some(pos) = by_path.iter().position(|p| p.path == path) {
            let earlier = by_path.remove(pos);
            problems.push((earlier.line, format!("{path} appears again on line {line}; that row is used")));
            // Map.set on a key that is there keeps its first place; the list is sorted by line below.
        }
        by_path.push(Parsed { line, path, target });
    }
    by_path.sort_by_key(|p| p.line);
    problems.sort_by_key(|p| p.0);
    Ok((by_path, problems))
}

/// `redirectCsvLoops`: the rows that would loop, furthest down the file first out, again and again.
async fn csv_loops(ctx: &Ctx<'_>, rows: &[Parsed]) -> R<Vec<(i64, String, String)>> {
    let mut stored: HashMap<String, Option<String>> = HashMap::new();
    let mut kept: Vec<(i64, String, String)> = rows.iter().map(|r| (r.line, r.path.clone(), r.target.clone())).collect();
    let mut skipped = Vec::new();
    loop {
        let mut worst: Option<usize> = None;
        for (idx, row) in kept.iter().enumerate() {
            let mut at: Option<String> = Some(row.2.clone());
            let mut hop = 0;
            while hop < 10 && at.as_deref().is_some_and(|a| a.starts_with('/')) {
                let from = super::kit_writes_a::norm_path(at.as_deref().unwrap_or("")).ok_or_else(|| back("csv loop: a target needs TS's URL rules"))?;
                if from == row.1 {
                    if worst.is_none_or(|w| row.0 > kept[w].0) {
                        worst = Some(idx);
                    }
                    break;
                }
                at = match kept.iter().find(|k| k.1 == from) {
                    Some(k) => Some(k.2.clone()),
                    None => {
                        if !stored.contains_key(&from) {
                            let r = query_opt_c(ctx, r#"select "target" from "url_redirect" where "url_redirect"."path" = $1"#, &[&from]).await?;
                            stored.insert(from.clone(), r.map(|r| r.get(0)));
                        }
                        stored.get(&from).cloned().flatten()
                    }
                };
                hop += 1;
            }
        }
        let Some(w) = worst else {
            skipped.sort_by_key(|s: &(i64, String, String)| s.0);
            return Ok(skipped);
        };
        skipped.push(kept.remove(w));
    }
}

/// `redirects.importCsv`: a dry run counts, a real one writes (`importRedirectsCsv`).
pub async fn redirects_import_csv(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_redirects_import_csv"), &i)?;
    let csv = s_at(&input, "csv").unwrap_or_default();
    if !csv.is_ascii() {
        return Err(back("csv: non-ASCII text (UTF-16 indices, JS trim)"));
    }
    let dry = input.get("dryRun").and_then(Value::as_bool).unwrap_or(false);
    super::heavy::heavy(ctx, "import").await?;
    let (parsed, mut problems) = parse_csv(csv)?;
    let loops = csv_loops(ctx, &parsed).await?;
    let rows: Vec<&Parsed> = parsed.iter().filter(|r| !loops.iter().any(|l| l.0 == r.line)).collect();
    for l in &loops {
        problems.push((l.0, format!("{} leads back to {}, so shoppers would go round in a loop; row skipped", l.2, l.1)));
    }
    problems.sort_by_key(|p| p.0);
    let probs = V::A(problems.iter().map(|(line, reason)| V::obj().set("line", *line).set("reason", reason.clone()).build()).collect());
    let (mut created, mut updated, mut unchanged) = (0i64, 0i64, 0i64);
    if !dry && !rows.is_empty() {
        let paths: Vec<String> = rows.iter().map(|r| r.path.clone()).collect();
        let found = query_c(ctx, r#"select "id", "path", "target" from "url_redirect" where "url_redirect"."path" = any($1)"#, &[&paths]).await?;
        let existing: HashMap<String, (uuid::Uuid, String)> = found.iter().map(|r| (r.get(1), (r.get(0), r.get(2)))).collect();
        let mut fresh = Vec::new();
        for r in &rows {
            match existing.get(&r.path) {
                None => fresh.push(*r),
                Some((_, t)) if *t == r.target => unchanged += 1,
                Some((id, _)) => {
                    exec_c(ctx, r#"update "url_redirect" set "target" = $1, "source" = 'manual', "updated_at" = $2 where "url_redirect"."id" = $3"#, &[&r.target, &now(), id]).await?;
                    updated += 1;
                }
            }
        }
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        let q = format!(r#"insert into "url_redirect" ("id", "store_id", "path", "target", "source") values ({NEW_ID_SQL}, $1, $2, $3, 'manual')"#);
        for r in &fresh {
            exec_c(ctx, &q, &[&ctx.scope.member.store_id, &r.path, &r.target]).await?;
        }
        created = fresh.len() as i64;
    }
    let out = V::obj().set("rows", rows.len() as i64).set("problems", probs).set("created", created).set("updated", updated).set("unchanged", unchanged).build();
    record_change(ctx, "redirects.importCsv", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_from_names() {
        assert_eq!(key_from_name("Size guide"), "size_guide");
        assert_eq!(key_from_name("  9 lives!"), "f_9_lives");
        assert_eq!(key_from_name("!!!"), "f");
        assert_eq!(key_from_name("Café"), "cafe");
        assert_eq!(key_from_name("Ｓｉｚｅ　ｇｕｉｄｅ"), "size_guide");
        assert_eq!(key_from_name("🎁 Gift note"), "gift_note");
        assert_eq!(key_from_name("幻"), "f");
    }

    #[test]
    fn dates_like_js() {
        assert!(is_real_date("2024-02-29"));
        assert!(!is_real_date("2023-02-29"));
        assert!(!is_real_date("0099-01-01"));
    }

    #[test]
    fn csv_reads_quotes_and_dupes() {
        let (rows, problems) = parse_csv("Redirect from,Redirect to\r\n/a,/b\n\"/c\",\"/d\"\n/a,/e\n").ok().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1].target, "/e");
        assert_eq!(problems[0].0, 2);
    }
}

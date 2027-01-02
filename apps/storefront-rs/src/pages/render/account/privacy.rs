//! The account's "Your data" page (`/account/privacy`) on a Blocks theme: React's `PrivacyPage`
//! (`app/-s/[storeId]/account/(signed-in)/privacy/page.tsx`: `AccountPageHead`, the client
//! `DataRequests` and `DeleteAccount` at its first step) inside its layout's `MainAccount`,
//! byte-equal with its server render on `testdata/account_privacy_cases.json`
//! (`tools/page_parity/gen_account_privacy.tsx`).
//!
//! The page script (`script`) does what React's state does, and its buttons post JSON to
//! `/theme-actions/<name>`, where Next calls the page's own server actions as they are
//! (`lib/account-form-actions.ts`), so every check stays theirs (the session, rate limits, the
//! channels, the code):
//! - "Request a copy": `data-copy` (`requestDataCopyAction`); then the same line as React, and the
//!   button stays off as React's refreshed page leaves it (the open request).
//! - "Delete my account", step by step as `DeleteAccount`: what happens, then "Send me a code to
//!   confirm" (`delete-code`, `requestDeletionCodeAction`), then the six digit code and the note
//!   (`delete-confirm`, `confirmDeletionAction`): the confirm button stays off until six digits are
//!   in, the box keeps digits only, "Keep my account" goes back to the start, errors show in
//!   place. A confirmed deletion signs the shopper out and goes to `/account/deleted`, where the
//!   action's redirect sends the browser.
//!
//! Hands back (`x-plain-skip-reason`): `privacy:signed-out` (Next redirects to sign in),
//! `:liquid`, `:staff`, `:template` (as the Orders page), `:time-zone`, `:date`, `:branding`,
//! `:theme-colour`.

use super::addresses::{js, CK_BUTTON_SECONDARY, CK_INPUT, CK_LABEL};
use super::{account_date, frame, icon, nav_for, ACCOUNT_INTRO, CK_BUTTON_PRIMARY, CK_CARD, CK_LIFT, HEADING};
use crate::pages::data::customer::CustomerData;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const ACCOUNT_CARD: &str = "flex flex-col gap-4 p-5 sm:p-6";
const CARD_TITLE: &str = "text-[1.0625rem]! leading-snug! font-semibold!";
const ACCOUNT_ERROR: &str = "flex items-start gap-2 text-[0.8125rem] leading-snug text-ck-danger";

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

/// `DeleteAccount`'s `START`: the secondary button in the danger colour.
fn start_class() -> String {
    CK_BUTTON_SECONDARY.replace("text-ck-ink!", "text-ck-danger!")
}

/// `DeleteAccount`'s `DANGER`: the primary button in the danger colour.
fn danger_class() -> String {
    CK_BUTTON_PRIMARY.replace("bg-ck-button!", "bg-ck-danger!").replace("text-ck-button-ink!", "text-white!")
}

fn open(r: &Json) -> bool {
    matches!(s(r, "status"), Some("open" | "in_progress"))
}

/// The page inside the layout's `<main>`.
pub fn main_html(input: &Json, style: &str) -> Result<String, &'static str> {
    let tz: Tz = s(input, "timeZone").unwrap_or("Asia/Kolkata").parse().map_err(|_| "privacy:time-zone")?;
    let requests = input["requests"].as_array().map_or(&[][..], Vec::as_slice);
    let copy_open = requests.iter().any(|r| s(r, "kind") == Some("export") && open(r));
    let deletion_pending = requests.iter().any(|r| s(r, "kind") == Some("delete") && open(r));
    let title = |id: &str, words: &str| format!("<h2 id=\"{id}\" class=\"{HEADING} {CARD_TITLE}\">{words}</h2>");

    let copy = format!(
        "<section class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD} gap-3!\" aria-labelledby=\"data-copy\">{}<p class=\"{ACCOUNT_INTRO}\">We will send you a file with your profile, addresses and orders.</p><div><button type=\"button\" class=\"{CK_BUTTON_SECONDARY} w-full sm:w-auto\"{}>{}Request a copy</button></div></section>",
        title("data-copy", "Get a copy of your data"),
        if copy_open { " disabled=\"\"" } else { "" },
        icon("download", "size-4 ")
    );
    let mut list = String::new();
    if !requests.is_empty() {
        let mut rows = String::new();
        for r in requests {
            let at = s(r, "createdAt").and_then(|a| DateTime::parse_from_rfc3339(a).ok()).ok_or("privacy:date")?;
            let status = s(r, "status").unwrap_or("");
            let (label, tone) = match status {
                "open" => ("Received", "text-ck-ink border-ck-line-strong bg-ck-soft"),
                "in_progress" => ("Being handled", "text-ck-ink border-ck-line-strong bg-ck-soft"),
                "completed" => ("Done", "text-ck-success border-ck-success/30 bg-ck-success-soft"),
                "rejected" => ("Declined", "text-ck-danger border-ck-danger/30 bg-ck-danger-soft"),
                _ => ("", "text-ck-ink border-ck-line-strong bg-ck-soft"),
            };
            let kind = match s(r, "kind") {
                Some("export") => "Copy of your data",
                Some("delete") => "Delete your account",
                _ => "",
            };
            rows.push_str(&format!(
                "<li class=\"flex min-h-14 items-center justify-between gap-3 py-3 flex-wrap\"><span class=\"flex flex-col gap-0.5\"><span class=\"text-[0.9375rem] text-ck-ink\">{kind}</span><span class=\"text-[0.8125rem] text-ck-muted\">Asked on {}</span></span><span class=\"inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[0.75rem] font-medium leading-5 {tone}\">{label}</span></li>",
                account_date(at.with_timezone(&Utc), tz)
            ));
        }
        list = format!(
            "<section class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD} gap-1!\" aria-labelledby=\"data-requests\">{}<ul class=\"flex flex-col divide-y divide-ck-line\">{rows}</ul></section>",
            title("data-requests", "Your requests")
        );
    }
    let delete = if deletion_pending {
        String::new()
    } else {
        format!(
            "<section class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD} gap-3!\" aria-labelledby=\"delete-account\">{}<div><button type=\"button\" class=\"{} w-full sm:w-auto\">{}Delete my account</button></div></section>",
            title("delete-account", "Delete your account"),
            start_class(),
            icon("trash", "size-4")
        )
    };
    let page = format!(
        "<header class=\"mb-5! flex flex-col gap-3 sm:mb-6! sm:flex-row sm:items-end sm:justify-between\"><div class=\"flex min-w-0 flex-col gap-1.5\"><h1 class=\"{HEADING} text-[1.75rem]! leading-[1.15]! font-bold!\">Your data</h1><p class=\"{ACCOUNT_INTRO}\">You can ask for a copy of the personal data we hold about you, or delete your account. We answer every request within the time the law gives us.</p></div></header><div class=\"flex max-w-[40rem] flex-col gap-4 sm:gap-5\"><div class=\"flex flex-col gap-4 sm:gap-5\">{copy}{list}</div>{delete}</div>"
    );
    let me = &input["me"];
    let email = s(me, "email").or(s(me, "phone")).unwrap_or("");
    let nav = nav_for(email, s(me, "name"), input["loyalty"]["account"] == true, "/account/privacy");
    Ok(super::frame_html(style, &nav, &page))
}

/// What React's `DataRequests` and `DeleteAccount` state do, without React (see the module note).
/// The steps' markup is `DeleteAccount`'s, written once here for the script.
pub fn script() -> String {
    let input_base = CK_INPUT.trim_end_matches(" h-13");
    let spinner = icon("spinner", "size-4 animate-spin motion-reduce:animate-none");
    let parts = json!({
        "intro": format!("<div><button type=\"button\" class=\"{} w-full sm:w-auto\">{}Delete my account</button></div>", start_class(), icon("trash", "size-4")),
        "body": format!("<p class=\"{ACCOUNT_INTRO}\">We erase your name, email, mobile number, saved addresses and preferences. We keep order and invoice records only as long as tax law requires. You will be signed out on every device.</p>"),
        "cancel": format!("<button type=\"button\" class=\"{CK_BUTTON_SECONDARY} h-13! w-full sm:w-auto\">Keep my account</button>"),
        "row": "<div class=\"flex flex-col-reverse gap-3 sm:flex-row\">",
        "send": format!("<button type=\"button\" class=\"{} sm:w-auto\">Send me a code to confirm</button>", danger_class()),
        "sending": format!("{spinner}Sending code"),
        "code": format!(
            "<div class=\"flex flex-col gap-2\"><label for=\"delete-code\" class=\"{CK_LABEL}\">Six digit code</label><input id=\"delete-code\" class=\"{CK_INPUT} max-w-[14rem] text-center tracking-[0.5em] tabular-nums\" inputmode=\"numeric\" autocomplete=\"one-time-code\" pattern=\"[0-9]{{6}}\" maxlength=\"6\" required=\"\" value=\"\"></div><div class=\"flex flex-col gap-2\"><label for=\"delete-reason\" class=\"{CK_LABEL}\">Anything you would like to tell us? (optional)</label><textarea id=\"delete-reason\" class=\"{input_base} min-h-24 py-3\" rows=\"3\" maxlength=\"2000\"></textarea></div>"
        ),
        "confirm": format!("<button type=\"submit\" class=\"{} sm:w-auto\" disabled=\"\">Delete my account</button>", danger_class()),
        "confirming": format!("{spinner}Deleting"),
        "introP": ACCOUNT_INTRO,
        "error": ACCOUNT_ERROR,
        "alert": icon("alert", "mt-px size-3.5 shrink-0"),
        "copySpin": icon("spinner", "size-4 animate-spin motion-reduce:animate-none"),
    });
    format!("(function(){{var T={};{}}})()", js(&parts), SCRIPT)
}

const SCRIPT: &str = r#"var d=document,main=d.querySelector('.account-layout__main');if(!main)return;
var post=function(a,body){return fetch('/theme-actions/'+a,{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:body||'',credentials:'same-origin'}).then(function(r){if(!r.ok)throw 0;return r.json()})};
var esc=function(t){return String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')};
var cs=main.querySelector('section[aria-labelledby="data-copy"]');if(cs){var cb=cs.querySelector('button'),rest=cb.innerHTML;
 var say=function(t){var p=cs.querySelector('[role=status]');if(!p){p=d.createElement('p');p.className='text-[0.8125rem] text-ck-ink';p.setAttribute('role','status');cs.appendChild(p)}p.textContent=t};
 cb.addEventListener('click',function(){var p=cs.querySelector('[role=status]');if(p)p.remove();cb.disabled=true;cb.setAttribute('aria-busy','true');cb.innerHTML=rest.replace(/<svg[\s\S]*?<\/svg>/,T.copySpin);
  post('data-copy').then(function(j){if(j.location){location.assign(j.location);return}cb.removeAttribute('aria-busy');cb.innerHTML=rest;if(j.ok){say('Request received. We will send the file to you soon.')}else{cb.disabled=false;say('Could not send the request. Please try again.')}}).catch(function(){cb.removeAttribute('aria-busy');cb.innerHTML=rest;cb.disabled=false;say('Could not send the request. Please try again.')})})}
var ds=main.querySelector('section[aria-labelledby="delete-account"]');if(!ds)return;var h2=ds.querySelector('h2');
var line=function(e){return e?'<p class="'+T.error+'" role="alert">'+T.alert+esc(e)+'</p>':''};
var clearRest=function(){while(h2.nextSibling)h2.nextSibling.remove()};
var intro=function(){clearRest();h2.insertAdjacentHTML('afterend',T.intro);ds.querySelector('button').addEventListener('click',function(){explain(null)})};
var wireCancel=function(){var c=ds.querySelector('button[type=button]:not([aria-busy])');c.addEventListener('click',intro);return c};
var explain=function(err){clearRest();h2.insertAdjacentHTML('afterend',T.body+line(err)+T.row+T.cancel+T.send+'</div>');var c=wireCancel(),b=c.nextElementSibling,rest=b.innerHTML;
 b.addEventListener('click',function(){var e=ds.querySelector('[role=alert]');if(e)e.remove();b.disabled=true;c.disabled=true;b.setAttribute('aria-busy','true');b.innerHTML=T.sending;
  post('delete-code').then(function(j){if(j.location){location.assign(j.location);return}if(!j.ok){explain(j.error||'We cannot send you a code right now. Please contact the store to delete your account.');return}code(j.hint||'',null)}).catch(function(){b.disabled=false;c.disabled=false;b.removeAttribute('aria-busy');b.innerHTML=rest})})};
var code=function(hint,err,keep){clearRest();h2.insertAdjacentHTML('afterend','<form class="flex flex-col gap-4"><p class="'+T.introP+'">We sent a six digit code to '+esc(hint)+'. Enter it to confirm.</p>'+T.code+line(err)+T.row+T.cancel+T.confirm+'</div></form>');
 var f=ds.querySelector('form'),inp=d.getElementById('delete-code'),note=d.getElementById('delete-reason'),c=wireCancel(),b=f.querySelector('button[type=submit]'),rest=b.innerHTML;
 if(keep){inp.value=keep[0];note.value=keep[1];b.disabled=inp.value.length!==6}
 inp.addEventListener('input',function(){var v=inp.value.replace(/\D/g,'');if(v!==inp.value)inp.value=v;b.disabled=v.length!==6});
 f.addEventListener('submit',function(e){e.preventDefault();if(inp.value.length!==6)return;var x=f.querySelector('[role=alert]');if(x)x.remove();b.disabled=true;c.disabled=true;b.setAttribute('aria-busy','true');b.innerHTML=T.confirming;
  post('delete-confirm','code='+encodeURIComponent(inp.value)+'&note='+encodeURIComponent(note.value)).then(function(j){if(j.location){location.assign(j.location);return}code(hint,j.error||'That code is not right. Check it and try again.',[inp.value,note.value])}).catch(function(){b.disabled=false;c.disabled=false;b.removeAttribute('aria-busy');b.innerHTML=rest})})};
ds.querySelector('button').addEventListener('click',function(){explain(null)});"#;

/// The page's input for the signed-in shopper, or why Next draws it.
pub async fn load(tx: &Tx<'_>, shopper: Option<&CustomerData>, store: &super::StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let Some(me) = shopper else { return Ok(Err("privacy:signed-out")) };
    // `customerDataRequests`: the newest 20.
    let rows = tx
        .query(
            "select id, number::int8, kind::text, status::text, created_at from data_request where customer_id = $1 order by created_at desc limit 20",
            &[&me.id],
        )
        .await?;
    let requests: Vec<Json> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<_, Uuid>(0).to_string(),
                "number": r.get::<_, i64>(1),
                "kind": r.get::<_, String>(2),
                "status": r.get::<_, String>(3),
                "createdAt": r.get::<_, DateTime<Utc>>(4).to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            })
        })
        .collect();
    let tz_name: String = tx.query("select timezone from store where id = $1", &[&tx.store]).await?.first().map(|r| r.get(0)).unwrap_or_else(|| "Asia/Kolkata".into());
    if tz_name.parse::<Tz>().is_err() {
        return Ok(Err("privacy:time-zone"));
    }
    let branding = match frame::look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(why) => return Ok(Err(if why == "account:branding" { "privacy:branding" } else { "privacy:theme-colour" })),
    };
    let points_nav = if store.installed.iter().any(|a| a == "loyalty") {
        let raw = tx.query("select apps -> 'settings' -> 'loyalty' from store where id = $1", &[&tx.store]).await?;
        let raw: Option<Json> = raw.first().and_then(|r| r.get(0));
        super::loyalty::settings(raw.as_ref()).account
    } else {
        false
    };
    let input = json!({
        "me": { "id": me.id.to_string(), "email": me.email, "name": me.name, "phone": me.phone },
        "timeZone": tz_name,
        "requests": requests,
        "loyalty": { "account": points_nav },
    });
    Ok(Ok((input, frame::branding_style(&branding))))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("testdata/account_privacy_cases.json");
    const REACT_ACTION: &str = "action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"";

    #[test]
    fn privacy_page_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 6);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let style = frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap());
            let html = c["html"].as_str().unwrap();
            let html = html.find("<script>addEventListener(\"submit\"").map_or(html, |at| &html[..at]);
            let want = html.replace(REACT_ACTION, &format!("action=\"{}\" method=\"post\"", super::super::SIGN_OUT_ACTION));
            let got = main_html(c, &style).unwrap();
            if got != want {
                let at = got.bytes().zip(want.bytes()).take_while(|(x, y)| x == y).count();
                let from = at.saturating_sub(150);
                panic!("{name} differs at {at}:\n rust: {}\nreact: {}", &got[from..(at + 150).min(got.len())], &want[from..(at + 150).min(want.len())]);
            }
        }
    }

    #[test]
    fn delete_steps_keep_react_classes() {
        let js = script();
        assert!(!js.contains("</script"));
        // `START` and `DANGER` as `DeleteAccount` builds them.
        assert!(start_class().contains("text-ck-danger!") && !start_class().contains("text-ck-ink!"));
        assert!(danger_class().contains("bg-ck-danger!") && danger_class().contains("text-white!"));
        // The confirm button starts off: six digits turn it on.
        assert!(js.contains("disabled=\\\"\\\"\\u003eDelete my account"));
    }
}

//! The account's Profile page (`/account/profile`) on a Blocks theme: React's `ProfilePage`
//! (`app/-s/[storeId]/account/(signed-in)/profile/page.tsx`: `AccountPageHead` and the client
//! `ProfileForm`) inside its layout's `MainAccount`, byte-equal with its server render on
//! `testdata/account_profile_cases.json` (`tools/page_parity/gen_account_profile.tsx`), the
//! phone picker drawn as a warm server draws it (the lazy `StorePhoneInput`, India only).
//!
//! Only while the page has no Security card: the store offers no passkeys and no Google, Apple
//! or Facebook sign-in (read from `preferences.customerAccounts` as switched on, whatever their
//! app's readiness: a switch on hands back), and the shopper has no linked sign-in. Otherwise
//! React draws `SecurityCard` (passkeys need WebAuthn in the browser), so Rust hands back
//! `profile:security`.
//!
//! The form keeps React's markup (no `action`). The page script (`script`) does what React's state
//! does: the switches, the pending Save, then posts JSON to `/theme-actions/profile-save`, which
//! runs `saveProfileAction`'s work (`updateProfile`) for the session's shopper; its field errors
//! come back in place (`name`, `phone`, `form`) and a success shows "Saved". The mobile number is
//! sent as React's picker sends it: `+91` and the digits typed (a leading 0 dropped), or empty.
//! Unlike React's picker, the box does not group the digits while typing.
//!
//! Hands back (`x-plain-skip-reason`): `profile:signed-out` (Next redirects to sign in),
//! `:security`, `:phone` (a saved number the picker would show other than as an Indian mobile),
//! `:liquid`, `:staff`, `:template` (as the Orders page), `:branding`, `:theme-colour`.

use super::super::main_product::html::esc;
use super::addresses::{field, js, CK_INPUT, CK_LABEL, CK_PANEL, SWITCH_TRACK};
use super::{frame, icon, nav_for, ACCOUNT_INTRO, CK_BUTTON_PRIMARY, CK_LIFT, HEADING};
use crate::pages::data::customer::CustomerData;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{json, Value as Json};

/// Where the form posts (`app/-s/[storeId]/theme-actions/[action]/route.ts`).
pub const SAVE_ACTION: &str = "/theme-actions/profile-save";

/// `flags.IN` (`react-phone-number-input/flags`), as the picker draws it.
const FLAG_IN: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 513 342"><title>India</title><path fill="#ff6820" d="M0 0h513v114H0V0z"></path><path fill="#FFF" d="M0 114h513v114H0V114z"></path><path fill="#046a38" d="M0 228h513v114H0V228z"></path><path fill="none" stroke="#07038d" stroke-width="4" d="M256.5 136.8c18.9 0 34.2 15.3 34.2 34.2s-15.3 34.2-34.2 34.2-34.2-15.3-34.2-34.2 15.3-34.2 34.2-34.2z"></path><path d="m265.3 138.2-17.6 65.7m17.6-65.7-17.6 65.7m25.8-62.3-34 58.9m41-53.5-48 48m53.4-41L227 188m62.3-25.8-65.7 17.6m66.9-8.8h-68m66.8 8.8-65.7-17.6m62.3 25.8L227 154m53.5 41-48-48m41 53.4-34-58.9m25.8 62.3-17.6-65.7m8.8 66.9v-68m-8.8 66.8 17.6-65.7m-25.8 62.3 34-58.9m-41 53.5 48.1-48.1M227.1 188l58.9-34m-62.3 25.8 65.7-17.6m-66.9 8.8h68m-66.8-8.8 65.7 17.6M227.1 154l58.9 34m-53.5-41 48.1 48.1m-41.1-53.5 34 58.9m-25.8-62.3 17.6 65.7" stroke="#07038d" stroke-width="2"></path></svg>"##;

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

/// What the picker's number box shows for a saved number: `toInputValue(value, 'IN')` then the
/// national format of an Indian mobile ("98765 43210"). `Some("")` for none; `None` for a number
/// it would show some other way (Next draws those).
pub fn phone_box(value: Option<&str>) -> Option<String> {
    let text = value.unwrap_or("").trim();
    if text.is_empty() {
        return Some(String::new());
    }
    let digits: String = text.chars().filter(char::is_ascii_digit).collect();
    let e164 = if text.starts_with('+') {
        digits
    } else {
        if digits.is_empty() {
            return Some(String::new());
        }
        let national = digits.strip_prefix('0').unwrap_or(&digits);
        if national.starts_with("91") && national.len() > 2 + 6 {
            national.to_string()
        } else {
            format!("91{national}")
        }
    };
    let n = e164.strip_prefix("91")?;
    let ok = n.len() == 10 && n.bytes().all(|b| b.is_ascii_digit()) && matches!(n.as_bytes()[0], b'6'..=b'9');
    ok.then(|| format!("{} {}", &n[..5], &n[5..]))
}

/// The page inside the layout's `<main>`.
pub fn main_html(input: &Json, style: &str) -> Result<String, &'static str> {
    let me = &input["me"];
    let phone = phone_box(s(me, "phone")).ok_or("profile:phone")?;
    let email_block = match s(me, "email").filter(|e| !e.is_empty()) {
        Some(e) => format!(
            "<p class=\"flex min-h-11 items-center gap-2 break-all text-[0.9375rem] text-ck-ink\">{}{}</p><span class=\"text-[0.8125rem] text-ck-muted\">Your email is how you sign in, so it cannot be changed here.</span>",
            icon("lock", "size-3.5 shrink-0 text-ck-muted"),
            esc(e)
        ),
        None => "<span class=\"text-[0.8125rem] text-ck-muted\">You sign in with your mobile number.</span>".into(),
    };
    let control = format!(
        "<!--$--><div class=\"flex w-full rounded-[var(--radius-input,0.625rem)] rounded-ck PhoneInput\"><div class=\"relative flex rounded-[inherit]\"><button type=\"button\" disabled=\"\" aria-haspopup=\"listbox\" aria-expanded=\"false\" aria-label=\"Country: India +91\" class=\"flex shrink-0 items-center gap-1.5 rounded-s-[inherit] outline-none focus-visible:z-10 {CK_INPUT} flex! w-auto! gap-1.5 rounded-e-none! border-e-0!\"><span class=\"flex h-4 w-6 shrink-0 overflow-hidden rounded-xs bg-line [&amp;_svg]:size-full\">{FLAG_IN}</span><span class=\"tabular-nums\">+91</span></button></div><input type=\"tel\" class=\"min-w-0 flex-1 rounded-e-[inherit] outline-none focus-visible:z-10 PhoneInputInput {CK_INPUT} rounded-s-none!\" autoComplete=\"tel\" id=\"profile-phone\" value=\"{}\"/></div><!--/$-->",
        esc(&phone)
    );
    let mut toggles = String::new();
    for (label, key) in [("Email me with news and offers", "acceptsMarketing"), ("Send me offers on WhatsApp", "acceptsWhatsapp"), ("Send me offers by SMS", "acceptsSms")] {
        let on = me[key] == true;
        toggles.push_str(&format!(
            "<label class=\"flex min-h-13 cursor-pointer items-center justify-between gap-4 px-4 py-3 text-[0.875rem] text-ck-ink\">{label}<input type=\"checkbox\" role=\"switch\" aria-checked=\"{on}\" class=\"peer sr-only\"{}/>{SWITCH_TRACK}</label>",
            if on { " checked=\"\"" } else { "" }
        ));
    }
    let page = format!(
        "<header class=\"mb-5! flex flex-col gap-3 sm:mb-6! sm:flex-row sm:items-end sm:justify-between\"><div class=\"flex min-w-0 flex-col gap-1.5\"><h1 class=\"{HEADING} text-[1.75rem]! leading-[1.15]! font-bold!\">Profile</h1><p class=\"{ACCOUNT_INTRO}\">Your details, and how the shop may reach you.</p></div></header><div class=\"flex flex-col gap-4 sm:gap-5\"><form class=\"{CK_PANEL} {CK_LIFT} flex max-w-[40rem] flex-col gap-5 p-5 sm:p-6\" aria-labelledby=\"profile-details\"><h2 id=\"profile-details\" class=\"{HEADING} text-[1.0625rem]! leading-snug! font-semibold!\">Your details</h2><div class=\"flex flex-col gap-1\"><span class=\"{CK_LABEL}\">Email</span>{email_block}</div>{}<div class=\"flex min-w-0 flex-col gap-2\"><label for=\"profile-phone\" class=\"{CK_LABEL}\">Mobile number</label><div class=\"relative\">{control}</div></div><fieldset class=\"flex flex-col gap-2\"><legend class=\"{CK_LABEL} mb-2\">Offers and news</legend><div class=\"rounded-ck border border-ck-line divide-y divide-ck-line\">{toggles}</div><span class=\"{ACCOUNT_INTRO} text-[0.8125rem]!\">You can change these any time. Order updates are sent either way.</span></fieldset><div class=\"flex flex-col gap-3 sm:flex-row sm:items-center\"><div class=\"sm:min-w-[12rem]\"><button type=\"submit\" class=\"{CK_BUTTON_PRIMARY}\">Save{}</button></div></div></form></div>",
        field("profile-name", "Name", s(me, "name").unwrap_or(""), false, "type=\"text\"", "name", None),
        icon("arrow", "size-4")
    );
    let email = s(me, "email").or(s(me, "phone")).unwrap_or("");
    let nav = nav_for(email, s(me, "name"), input["loyalty"]["account"] == true, "/account/profile");
    Ok(super::frame_html(style, &nav, &page))
}

/// What React's `ProfileForm` state does, without React (see the module note). `P` = the pending
/// button's inside, `A` = `CheckoutIcon alert`, `C` = `check`, `U` = where it posts.
pub fn script() -> String {
    let pending = format!("{}Saving", icon("spinner", "size-4 animate-spin motion-reduce:animate-none"));
    format!(
        "(function(){{var P={},A={},C={},U={};{}}})()",
        js(&Json::from(pending)),
        js(&Json::from(icon("alert", "mt-px! size-3.5"))),
        js(&Json::from(icon("check", "size-4"))),
        js(&Json::from(SAVE_ACTION)),
        SCRIPT
    )
}

const SCRIPT: &str = r#"var d=document,form=d.querySelector('form[aria-labelledby="profile-details"]');if(!form)return;var btn=form.querySelector('button[type=submit]'),rest=btn.innerHTML,row=btn.parentNode.parentNode;
var sw=form.querySelectorAll('input[role=switch]');Array.prototype.forEach.call(sw,function(x){x.addEventListener('change',function(){x.setAttribute('aria-checked',String(x.checked))})});
var IDS={name:'profile-name',phone:'profile-phone'};
var clear=function(){form.querySelectorAll('p[id$="-error"],p[role=alert]').forEach(function(p){p.remove()});form.querySelectorAll('[aria-invalid]').forEach(function(el){el.removeAttribute('aria-invalid');el.removeAttribute('aria-describedby')})};
var saved=function(on){var s=row.querySelector('[role=status]');if(s)s.remove();if(!on)return;s=d.createElement('span');s.className='inline-flex items-center gap-1.5 text-[0.875rem] font-medium text-ck-success';s.setAttribute('role','status');s.innerHTML=C;s.appendChild(d.createTextNode('Saved'));row.appendChild(s)};
var show=function(errs){clear();Object.keys(errs).forEach(function(k){if(k==='form'){var p=d.createElement('p');p.className='flex items-start gap-2 text-[0.8125rem] leading-snug text-ck-danger';p.setAttribute('role','alert');p.textContent=errs[k];row.before(p);return}var id=IDS[k];if(!id)return;var el=d.getElementById(id);if(!el)return;el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby',id+'-error');var p=d.createElement('p');p.id=id+'-error';p.className='flex items-start gap-1.5 text-[0.8125rem] leading-snug text-ck-danger';p.innerHTML=A;p.appendChild(d.createTextNode(errs[k]));el.closest('.relative').after(p)})};
var busy=function(on){btn.disabled=on;if(on){btn.setAttribute('aria-busy','true');btn.innerHTML=P}else{btn.removeAttribute('aria-busy');btn.innerHTML=rest}};
var phone=function(){var t=d.getElementById('profile-phone').value.replace(/\D/g,'');if(!t)return'';return'+91'+t.replace(/^0/,'')};
form.addEventListener('submit',function(e){e.preventDefault();saved(false);busy(true);
 var b=new URLSearchParams();b.set('name',d.getElementById('profile-name').value);b.set('phone',phone());b.set('acceptsMarketing',String(sw[0].checked));b.set('acceptsWhatsapp',String(sw[1].checked));b.set('acceptsSms',String(sw[2].checked));
 fetch(U,{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:b.toString(),credentials:'same-origin'}).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(j){busy(false);if(j.ok){clear();saved(true);return}if(j.location){location.assign(j.location);return}show(j.errors||{})}).catch(function(){busy(false);show({form:'Could not save. Try again.'})})});"#;

/// Whether `preferences.customerAccounts` switches on passkeys or a social sign-in (Google, Apple,
/// Facebook): any of them may show the Security card.
pub fn security_switched_on(preferences: &Json) -> bool {
    let a = &preferences["customerAccounts"];
    a["passkeys"] == true || ["google", "apple", "facebook"].iter().any(|p| a["providers"][p]["enabled"] == true)
}

/// The page's input for the signed-in shopper, or why Next draws it.
pub async fn load(tx: &Tx<'_>, shopper: Option<&CustomerData>, store: &super::StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let Some(me) = shopper else { return Ok(Err("profile:signed-out")) };
    if security_switched_on(store.preferences) {
        return Ok(Err("profile:security"));
    }
    if !tx.query("select 1 from customer_identity where customer_id = $1 limit 1", &[&me.id]).await?.is_empty() {
        return Ok(Err("profile:security"));
    }
    let row = tx.query("select accepts_marketing, accepts_whatsapp, accepts_sms from customer where id = $1", &[&me.id]).await?;
    let Some(c) = row.first() else { return Ok(Err("profile:signed-out")) };
    let branding = match frame::look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(why) => return Ok(Err(if why == "account:branding" { "profile:branding" } else { "profile:theme-colour" })),
    };
    let points_nav = if store.installed.iter().any(|a| a == "loyalty") {
        let raw = tx.query("select apps -> 'settings' -> 'loyalty' from store where id = $1", &[&tx.store]).await?;
        let raw: Option<Json> = raw.first().and_then(|r| r.get(0));
        super::loyalty::settings(raw.as_ref()).account
    } else {
        false
    };
    let input = json!({
        "me": {
            "id": me.id.to_string(), "email": me.email, "name": me.name, "phone": me.phone,
            "acceptsMarketing": c.get::<_, bool>(0), "acceptsWhatsapp": c.get::<_, bool>(1), "acceptsSms": c.get::<_, bool>(2),
        },
        "loyalty": { "account": points_nav },
    });
    Ok(Ok((input, frame::branding_style(&branding))))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("testdata/account_profile_cases.json");
    const REACT_ACTION: &str = "action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"";

    #[test]
    fn profile_page_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 8);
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
    fn phone_box_as_the_picker() {
        assert_eq!(phone_box(None).as_deref(), Some(""));
        assert_eq!(phone_box(Some("  ")).as_deref(), Some(""));
        assert_eq!(phone_box(Some("+919876543210")).as_deref(), Some("98765 43210"));
        assert_eq!(phone_box(Some("98765 43210")).as_deref(), Some("98765 43210"));
        assert_eq!(phone_box(Some("09876543210")).as_deref(), Some("98765 43210"));
        assert_eq!(phone_box(Some("919876543210")).as_deref(), Some("98765 43210"));
        // Another country, a landline or a short number: the picker shows them its own way.
        assert_eq!(phone_box(Some("+14155550100")), None);
        assert_eq!(phone_box(Some("+911123456789")), None);
        assert_eq!(phone_box(Some("+91987654")), None);
    }

    #[test]
    fn security_switches() {
        assert!(!security_switched_on(&json!({})));
        assert!(!security_switched_on(&json!({ "customerAccounts": { "providers": { "truecaller": { "enabled": true } } } })));
        assert!(security_switched_on(&json!({ "customerAccounts": { "passkeys": true } })));
        assert!(security_switched_on(&json!({ "customerAccounts": { "providers": { "apple": { "enabled": true } } } })));
    }

    #[test]
    fn script_is_safe() {
        assert!(!script().contains("</script"));
    }
}

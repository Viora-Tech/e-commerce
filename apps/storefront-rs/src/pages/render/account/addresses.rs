//! The account's Addresses page (`/account/addresses`) on a Blocks theme: React's
//! `AddressesPage` (`app/-s/[storeId]/account/(signed-in)/addresses/page.tsx`: the client
//! `AddressBook` and its `AddressForm`) inside its layout's `MainAccount`, byte-equal with its
//! server render on `testdata/account_addresses_cases.json`
//! (`tools/page_parity/gen_account_addresses.tsx`), including the form a click on Add or Edit
//! opens: Rust draws it for `?edit=new` / `?edit=<id>` (the page script's links).
//!
//! The form posts as a plain form to `/theme-actions/address-save` (the React form carries the
//! same `action`, `lib/account-form-actions.ts`; Rust's `actions/account.rs` while
//! `STOREFRONT_RS_ACTIONS` names `account`). The page script (`script`) does what React's state
//! does: the Add / Edit / Cancel switches, Set as default and Delete (with the same confirm), the
//! State picker, the default switch, the form's own PIN code and State check, the pending look and
//! the server's errors in place.
//!
//! Hands back (`x-plain-skip-reason`): `addresses:signed-out` (Next redirects to sign in),
//! `:liquid`, `:staff`, `:template` (as the Orders page), `:branding`, `:theme-colour`.

use super::super::main_product::html::esc;
use super::{frame, icon, nav_for, CK_CARD, CK_LIFT, HEADING};
use crate::pages::data::customer::CustomerData;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{json, Value as Json};
use uuid::Uuid;

/// `INDIAN_STATES` (`data/indian-states.ts`), in the picker's order.
pub const STATES: [(&str, &str); 36] = [
    ("AN", "Andaman and Nicobar Islands"),
    ("AP", "Andhra Pradesh"),
    ("AR", "Arunachal Pradesh"),
    ("AS", "Assam"),
    ("BR", "Bihar"),
    ("CG", "Chhattisgarh"),
    ("CH", "Chandigarh"),
    ("DN", "Dadra and Nagar Haveli and Daman and Diu"),
    ("DL", "Delhi"),
    ("GA", "Goa"),
    ("GJ", "Gujarat"),
    ("HR", "Haryana"),
    ("HP", "Himachal Pradesh"),
    ("JK", "Jammu and Kashmir"),
    ("JH", "Jharkhand"),
    ("KA", "Karnataka"),
    ("KL", "Kerala"),
    ("LA", "Ladakh"),
    ("LD", "Lakshadweep"),
    ("MP", "Madhya Pradesh"),
    ("MH", "Maharashtra"),
    ("MN", "Manipur"),
    ("ML", "Meghalaya"),
    ("MZ", "Mizoram"),
    ("NL", "Nagaland"),
    ("OD", "Odisha"),
    ("PY", "Puducherry"),
    ("PB", "Punjab"),
    ("RJ", "Rajasthan"),
    ("SK", "Sikkim"),
    ("TN", "Tamil Nadu"),
    ("TS", "Telangana"),
    ("TR", "Tripura"),
    ("UP", "Uttar Pradesh"),
    ("UK", "Uttarakhand"),
    ("WB", "West Bengal"),
];

const ACCOUNT_CARD: &str = "flex flex-col gap-4 p-5 sm:p-6";
const ACCOUNT_STAGGER: &str = "[animation-delay:calc(min(var(--i),6)*40ms)]";
const ACCOUNT_LINK_BASE: &str = "inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-sm bg-transparent! p-0! text-[0.875rem]! font-medium!";
const ACCOUNT_LINK_REST: &str = "no-underline outline-none touch-manipulation hover:underline underline-offset-4 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-50";
pub(crate) const CK_BUTTON_SECONDARY: &str = "inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-ck-button! border! border-ck-line! bg-ck-field! px-4 text-[0.9375rem]! font-medium! text-ck-ink! no-underline outline-none transition-colors duration-150 hover:bg-ck-soft! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none";
pub(crate) const CK_BUTTON_PRIMARY: &str = "inline-flex h-13 w-full items-center justify-center gap-2 whitespace-nowrap rounded-ck-button! bg-ck-button! px-6 text-[0.9375rem]! font-semibold! tracking-normal! text-ck-button-ink! [box-shadow:0_1px_2px_rgb(0_0_0/0.3),inset_0_1px_0_rgb(255_255_255/0.2)] outline-none touch-manipulation transition-[filter,scale,box-shadow] duration-(--duration-press) ease-out hover:brightness-[1.08] active:scale-(--motion-press-scale) focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:brightness-100 disabled:active:scale-100";
pub(crate) const CK_PANEL: &str = "rounded-[calc(var(--ck-radius)*1.2)] bg-ck-bg [--ck-field:var(--ck-canvas)] [box-shadow:var(--ck-section-shadow)]";
pub(crate) const CK_INPUT: &str = "block w-full rounded-ck border border-ck-line bg-ck-field px-3.5 text-[1rem]! text-ck-ink! outline-none lg:text-[0.9375rem]! transition-[border-color,box-shadow] duration-150 placeholder:text-ck-muted/70 hover:border-ck-muted/50 focus:border-ck-accent-lift focus:[box-shadow:0_0_0_1px_var(--ck-accent-lift)] focus-within:border-ck-accent-lift focus-within:[box-shadow:0_0_0_1px_var(--ck-accent-lift)] disabled:opacity-60 motion-reduce:transition-none aria-invalid:border-ck-danger aria-invalid:focus:[box-shadow:0_0_0_3px_var(--ck-danger-ring)] [&amp;:is(input):read-only]:bg-ck-soft [&amp;:is(input):read-only]:text-ck-muted! h-13";
pub(crate) const CK_LABEL: &str = "text-[0.8125rem] font-medium text-ck-ink";
pub(crate) const REQUIRED: &str = "<span aria-hidden=\"true\" class=\"ms-0.5 text-ck-danger\">*</span>";
pub(crate) const SWITCH_TRACK: &str = "<span aria-hidden=\"true\" class=\"flex h-6 w-10 shrink-0 items-center rounded-full bg-ck-soft p-0.5 inset-ring inset-ring-ck-line-strong transition-colors duration-150 ease-out peer-checked:bg-ck-button peer-checked:inset-ring-transparent peer-focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] peer-checked:[&amp;&gt;span]:translate-x-4 peer-checked:[&amp;&gt;span]:bg-ck-button-ink motion-reduce:transition-none\"><span class=\"size-5 rounded-full bg-ck-muted transition-[translate,background-color] duration-150 ease-out motion-reduce:transition-none\"></span></span>";

/// Where the form posts (`ADDRESS_SAVE`, the theme-actions route's plain twin of
/// `saveAddressAction`).
pub const SAVE_ACTION: &str = "/theme-actions/address-save";

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

pub(crate) fn state_name(code: &str) -> &str {
    STATES.iter().find(|(c, _)| *c == code).map_or(code, |(_, n)| n)
}

/// `CheckoutField` (text input, no error: the server's come back through the script).
pub(crate) fn field(id: &str, label: &str, value: &str, required: bool, extra: &str, auto: &str, max: Option<u32>) -> String {
    let req_attr = if required { " required=\"\" aria-required=\"true\"" } else { "" };
    let max = max.map(|m| format!(" maxLength=\"{m}\"")).unwrap_or_default();
    format!(
        "<div class=\"flex min-w-0 flex-col gap-2\"><label for=\"{id}\" class=\"{CK_LABEL}\">{label}{}</label><div class=\"relative\"><input id=\"{id}\" class=\"{CK_INPUT}  \" {extra}{req_attr} autoComplete=\"{auto}\"{max} name=\"{id}\" value=\"{}\"/></div></div>",
        if required { REQUIRED } else { "" },
        esc(value)
    )
}

/// `AddressForm` for the address book (`address` None adds one).
fn form_html(a: Option<&Json>, default_checked: bool) -> String {
    address_form(a, default_checked, None)
}

/// `AddressForm`'s `labels` with an `onSave` (an order's "Change address"): not a plain post,
/// no hidden id, no default-address switch.
pub(crate) struct SaveElsewhere<'a> {
    pub title: &'a str,
    pub save: &'a str,
    pub cancel: &'a str,
}

/// `AddressForm`: the address book's (`elsewhere` None) or one saving elsewhere.
pub(crate) fn address_form(a: Option<&Json>, default_checked: bool, elsewhere: Option<&SaveElsewhere>) -> String {
    let id = a.and_then(|a| s(a, "id")).unwrap_or("");
    let p = format!("address-{}", if id.is_empty() { "new" } else { id });
    let v = |k: &str| a.and_then(|a| s(a, k)).unwrap_or("");
    let is_default = a.map_or(default_checked, |a| a["isDefault"] == true);
    let state = v("stateCode");
    let mut options = format!("<option value=\"\"{}>State</option>", if state.is_empty() { " selected=\"\"" } else { "" });
    for (c, n) in STATES {
        options.push_str(&format!("<option value=\"{c}\"{}>{n}</option>", if c == state { " selected=\"\"" } else { "" }));
    }
    let shown = if state.is_empty() { "State" } else { STATES.iter().find(|(c, _)| *c == state).map_or("", |(_, n)| n) };
    let select = format!(
        "<div class=\"col-span-2 md:col-span-1\"><div class=\"relative flex min-w-0 flex-col gap-2\"><span id=\"{p}-state-label\" class=\"{CK_LABEL}\">State{REQUIRED}</span><select aria-hidden=\"true\" tabindex=\"-1\" name=\"{p}-state\" autoComplete=\"address-level1\" class=\"sr-only\">{options}</select><button id=\"{p}-state\" type=\"button\" aria-haspopup=\"listbox\" aria-expanded=\"false\" aria-labelledby=\"{p}-state-label {p}-state\" class=\"{CK_INPUT} flex cursor-pointer items-center gap-2 text-left\"><span class=\"min-w-0 flex-1 truncate\">{}</span>{}</button></div></div>",
        esc(shown),
        icon("chevron", "size-4 shrink-0 text-ck-muted")
    );
    let toggle = if elsewhere.is_some() || a.is_some_and(|a| a["isDefault"] == true) {
        String::new()
    } else {
        format!(
            "<div class=\"rounded-ck border border-ck-line divide-y divide-ck-line\"><label class=\"flex min-h-13 cursor-pointer items-center justify-between gap-4 px-4 py-3 text-[0.875rem] text-ck-ink\">Use as my default address<input type=\"checkbox\" role=\"switch\" aria-checked=\"{is_default}\" class=\"peer sr-only\" name=\"isDefault\"{} value=\"true\"/>{SWITCH_TRACK}</label></div>",
            if is_default { " checked=\"\"" } else { "" }
        )
    };
    // The book's form also works as a plain post; one saving elsewhere does not.
    let plain = match elsewhere {
        Some(_) => String::new(),
        None => format!(" action=\"{SAVE_ACTION}\" method=\"post\"><input type=\"hidden\" name=\"id\" value=\"{}\"/", esc(id)),
    };
    format!(
        "<form class=\"{CK_PANEL} {CK_LIFT} flex flex-col gap-4 p-5 sm:p-6\" aria-labelledby=\"{p}-title\"{plain}><h2 id=\"{p}-title\" class=\"{HEADING} text-[1.0625rem]! leading-snug! font-semibold!\">{}</h2><div class=\"grid gap-4 md:grid-cols-2\">{}{}</div>{}{}<div class=\"grid grid-cols-2 gap-4 md:grid-cols-3\">{}{}{select}</div>{toggle}<div class=\"flex flex-col-reverse gap-3 sm:flex-row sm:items-center\"><button type=\"button\" class=\"{CK_BUTTON_SECONDARY} h-13! w-full sm:w-auto\">{}</button><div class=\"sm:ms-auto sm:min-w-[12rem]\"><button type=\"submit\" class=\"{CK_BUTTON_PRIMARY}\">{}{}</button></div></div></form>",
        match elsewhere {
            Some(l) => l.title,
            None if a.is_some() => "Edit address",
            None => "New address",
        },
        field(&format!("{p}-name"), "Full name", v("name"), true, "type=\"text\"", "name", None),
        field(&format!("{p}-phone"), "Mobile number", v("phone"), true, "type=\"tel\" inputMode=\"tel\"", "tel", None),
        field(&format!("{p}-line1"), "House, building, street", v("line1"), true, "type=\"text\"", "address-line1", None),
        field(&format!("{p}-line2"), "Area, landmark (optional)", v("line2"), false, "type=\"text\"", "address-line2", None),
        field(&format!("{p}-pincode"), "PIN code", v("pincode"), true, "type=\"text\" inputMode=\"numeric\"", "postal-code", Some(6)),
        field(&format!("{p}-city"), "City", v("city"), true, "type=\"text\"", "address-level2", None),
        elsewhere.map_or("Cancel", |l| l.cancel),
        elsewhere.map_or("Save address", |l| l.save),
        icon("arrow", "size-4")
    )
}

/// One saved address's card.
fn card_html(a: &Json, i: usize) -> String {
    let line2 = s(a, "line2").filter(|l| !l.is_empty()).map(|l| format!("<!-- -->, {l}")).unwrap_or_default();
    let default = a["isDefault"] == true;
    format!(
        "<li style=\"--i:{i}\" class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD} {ACCOUNT_STAGGER} gap-3!\"><div class=\"flex items-start justify-between gap-3\"><address class=\"min-w-0 text-[0.9375rem] leading-relaxed text-ck-ink not-italic\"><span class=\"block font-semibold\">{}</span><span class=\"block text-ck-muted\">{}{}</span><span class=\"block text-ck-muted\">{}<!-- -->, <!-- -->{}<!-- --> <!-- -->{}</span><span class=\"block text-ck-muted tabular-nums\">{}</span></address>{}</div><div class=\"mt-auto flex flex-wrap items-center gap-x-5 gap-y-0 border-t border-ck-line pt-1\"><button type=\"button\" class=\"{ACCOUNT_LINK_BASE} text-ck-ink! {ACCOUNT_LINK_REST}\">{}Edit</button>{}<button type=\"button\" class=\"{ACCOUNT_LINK_BASE} text-ck-danger! {ACCOUNT_LINK_REST} ms-auto\">{}Delete</button></div></li>",
        esc(s(a, "name").unwrap_or("")),
        esc(s(a, "line1").unwrap_or("")),
        line2_esc(&line2),
        esc(s(a, "city").unwrap_or("")),
        esc(state_name(s(a, "stateCode").unwrap_or(""))),
        esc(s(a, "pincode").unwrap_or("")),
        esc(s(a, "phone").unwrap_or("")),
        if default { "<span class=\"inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[0.75rem] font-medium leading-5 text-ck-ink border-ck-line-strong bg-ck-soft\">Default</span>" } else { "" },
        icon("edit", "size-3.5"),
        if default { String::new() } else { format!("<button type=\"button\" class=\"{ACCOUNT_LINK_BASE} text-ck-ink! {ACCOUNT_LINK_REST}\">{}Set as default</button>", icon("check", "size-3.5")) },
        icon("trash", "size-3.5")
    )
}

/// `<!-- -->, <line2>` with only the line escaped.
fn line2_esc(l: &str) -> String {
    match l.strip_prefix("<!-- -->") {
        Some(rest) => format!("<!-- -->{}", esc(rest)),
        None => String::new(),
    }
}

/// The book, default first (a stable sort, as `Array.prototype.sort`).
fn sorted(input: &Json) -> Vec<&Json> {
    let mut list: Vec<&Json> = input["addresses"].as_array().map(|a| a.iter().collect()).unwrap_or_default();
    list.sort_by_key(|a| a["isDefault"] != true);
    list
}

pub fn main_html(input: &Json, style: &str) -> String {
    let editing = s(input, "editing");
    let adding = editing == Some("new");
    let list = sorted(input);
    let add = if adding {
        String::new()
    } else {
        format!("<div class=\"shrink-0\"><button type=\"button\" class=\"{CK_BUTTON_SECONDARY} w-full sm:w-auto\">{}Add address</button></div>", icon("plus", "size-4"))
    };
    let mut body = String::new();
    if adding {
        body.push_str(&form_html(None, list.is_empty()));
    }
    if list.is_empty() && !adding {
        body.push_str(&format!(
            "<div class=\"{CK_CARD} {CK_LIFT} flex flex-col items-center gap-3 px-6 py-10 text-center\"><span class=\"grid size-12 place-items-center rounded-full bg-ck-soft text-ck-muted\">{}</span><h2 class=\"{HEADING} text-[1.0625rem]! leading-snug! font-semibold!\">No saved addresses</h2><p class=\"max-w-[22rem] text-[0.9375rem] text-ck-muted\">Save an address to check out faster next time.</p></div>",
            icon("pin", "size-5")
        ));
    }
    body.push_str("<ul class=\"grid gap-3 sm:gap-4 md:grid-cols-2 \">");
    for (i, a) in list.iter().enumerate() {
        if editing.is_some() && editing == s(a, "id") {
            body.push_str(&format!("<li class=\"md:col-span-2\">{}</li>", form_html(Some(a), a["isDefault"] == true)));
        } else {
            body.push_str(&card_html(a, i));
        }
    }
    body.push_str("</ul>");
    let page = format!(
        "<header class=\"mb-5! flex flex-col gap-3 sm:mb-6! sm:flex-row sm:items-end sm:justify-between\"><div class=\"flex min-w-0 flex-col gap-1.5\"><h1 class=\"{HEADING} text-[1.75rem]! leading-[1.15]! font-bold!\">Addresses</h1><p class=\"max-w-[36rem] text-[0.9375rem] leading-normal text-ck-muted\">Pick one at checkout in a tap instead of typing it again.</p></div>{add}</header><div class=\"flex flex-col gap-4\">{body}</div>"
    );
    let me = &input["me"];
    let email = s(me, "email").or(s(me, "phone")).unwrap_or("");
    let nav = nav_for(email, s(me, "name"), input["loyalty"]["account"] == true, "/account/addresses");
    super::frame_html(style, &nav, &page)
}

/// A `?edit=` value the page opens a form for: `new`, or one of the shopper's address ids as
/// the script writes it (lower case). Anything else opens nothing, as React's `editing` would.
fn editing_of(query: &str, ids: &[String]) -> Option<String> {
    let raw = form_urlencoded::parse(query.trim_start_matches('?').as_bytes()).find(|(k, _)| k == "edit").map(|(_, v)| v.into_owned())?;
    (raw == "new" || ids.iter().any(|i| *i == raw)).then_some(raw)
}

/// The page's input for the signed-in shopper, or why Next draws it.
pub async fn load(tx: &Tx<'_>, shopper: Option<&CustomerData>, query: &str, store: &super::StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let Some(me) = shopper else { return Ok(Err("addresses:signed-out")) };
    // `listAddresses`: default first, then newest.
    let rows = tx
        .query(
            "select id, name, line1, line2, city, state_code, pincode, phone, is_default from customer_address \
             where customer_id = $1 order by is_default desc, created_at desc, id asc",
            &[&me.id],
        )
        .await?;
    let addresses: Vec<Json> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<_, Uuid>(0).to_string(),
                "name": r.get::<_, String>(1),
                "line1": r.get::<_, String>(2),
                "line2": r.get::<_, Option<String>>(3),
                "city": r.get::<_, String>(4),
                "stateCode": r.get::<_, String>(5),
                "pincode": r.get::<_, String>(6),
                "phone": r.get::<_, String>(7),
                "isDefault": r.get::<_, bool>(8),
            })
        })
        .collect();
    let ids: Vec<String> = addresses.iter().filter_map(|a| s(a, "id").map(str::to_string)).collect();
    let branding = match frame::look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(why) => return Ok(Err(if why == "account:branding" { "addresses:branding" } else { "addresses:theme-colour" })),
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
        "addresses": addresses,
        "editing": editing_of(query, &ids),
        "loyalty": { "account": points_nav },
    });
    Ok(Ok((input, frame::branding_style(&branding))))
}

/// `JSON.stringify` safe inside a `<script>`.
pub(crate) fn js(v: &Json) -> String {
    v.to_string().replace('<', "\\u003c").replace('>', "\\u003e").replace('&', "\\u0026").replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029")
}

/// What React's state does on the page (see the module note). `P` = the pending submit button,
/// `A` = `CheckoutIcon alert`, `C` = `check`, `S` = `search`.
pub fn script(input: &Json) -> String {
    let ids: Vec<Json> = sorted(input).iter().filter_map(|a| s(a, "id").map(Json::from)).collect();
    let pending = format!("{}Saving", icon("spinner", "size-4 animate-spin motion-reduce:animate-none"));
    let states: Vec<Json> = std::iter::once(json!(["", "State"])).chain(STATES.iter().map(|(c, n)| json!([c, n]))).collect();
    format!(
        "(function(){{var I={},E={},P={},A={},C={},S={},O={};{}\n{}}})()",
        js(&Json::from(ids)),
        js(&input.get("editing").cloned().unwrap_or(Json::Null)),
        js(&Json::from(pending)),
        js(&Json::from(icon("alert", "mt-px! size-3.5"))),
        js(&Json::from(icon("check", "size-4 shrink-0 text-ck-accent-lift"))),
        js(&Json::from(icon("search", "size-4 shrink-0 text-ck-muted"))),
        js(&Json::from(states)),
        ADDRESS_FORM_JS,
        SCRIPT
    )
}

/// `AddressForm`'s behaviour without React, shared with the order page's "Change address":
/// `addressForm(form, states, check icon, search icon, alert icon, pending label)` wires the state
/// picker (with search), the field errors (`show({field: words})`, `form` for the whole form), the
/// pending submit and `check()` (PIN code and state before a round trip: false when not fine).
pub(crate) const ADDRESS_FORM_JS: &str = r#"function addressForm(form,O,C,S,A,P){var d=document;
var pre=form.getAttribute('aria-labelledby').replace(/-title$/,'');
var cancel=form.querySelector('button[type=button]:not([aria-haspopup])'),submit=form.querySelector('button[type=submit]'),rest=submit.innerHTML;
var sel=form.querySelector('select'),trig=d.getElementById(pre+'-state'),root=trig.parentNode,panel=null,act=0,q='';
var esc=function(t){return t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')};
var shown=function(){var n=q.trim().toLowerCase();return n?O.filter(function(o){return o[1].toLowerCase().indexOf(n)>=0}):O};
var close=function(back){if(!panel)return;panel.remove();panel=null;trig.setAttribute('aria-expanded','false');d.removeEventListener('pointerdown',outside);if(back)trig.focus()};
var pick=function(v){sel.value=v;var o=O.filter(function(x){return x[0]===v})[0];trig.firstChild.textContent=o?o[1]:'';close(true)};
var draw=function(){var list=panel.querySelector('[role=listbox]'),s=shown(),h='';s.forEach(function(o,i){h+='<div id="'+pre+'-state-list-'+i+'" role="option" tabindex="-1" aria-selected="'+(o[0]===sel.value)+'" class="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[0.5rem] px-2.5 text-[0.9375rem] text-ck-ink '+(i===act?'bg-ck-soft':'')+'"><span class="min-w-0 flex-1 truncate">'+esc(o[1])+'</span>'+(o[0]===sel.value?C:'')+'</div>'});if(!s.length)h='<p class="px-2.5 py-3 text-[0.875rem] text-ck-muted">Nothing matches that.</p>';list.innerHTML=h;var inp=panel.querySelector('input');if(s[act])inp.setAttribute('aria-activedescendant',pre+'-state-list-'+act);else inp.removeAttribute('aria-activedescendant');
 Array.prototype.forEach.call(list.children,function(el,i){if(el.getAttribute('role')!=='option')return;el.addEventListener('pointerenter',function(){if(act!==i){act=i;draw()}});el.addEventListener('click',function(){pick(s[i][0])})})};
var outside=function(e){if(!root.contains(e.target))close(false)};
var key=function(e){var s=shown();if(e.key==='Escape'){e.preventDefault();close(true)}else if(e.key==='ArrowDown'){e.preventDefault();act=Math.min(act+1,s.length-1);draw()}else if(e.key==='ArrowUp'){e.preventDefault();act=Math.max(act-1,0);draw()}else if(e.key==='Enter'){e.preventDefault();if(s[act])pick(s[act][0])}};
trig.addEventListener('click',function(){if(panel){close(false);return}q='';act=Math.max(0,O.findIndex(function(o){return o[0]===sel.value}));panel=d.createElement('div');panel.className='absolute inset-x-0 top-full z-20 mt-1 flex min-w-[12rem] flex-col overflow-hidden rounded-ck bg-ck-bg [box-shadow:var(--ck-section-shadow)]';panel.innerHTML='<div class="flex items-center gap-2 border-b border-ck-line px-3.5">'+S+'<input type="text" role="combobox" aria-controls="'+pre+'-state-list" aria-expanded="true" aria-label="Search" placeholder="Search" autocomplete="off" class="h-11 min-w-0 flex-1 bg-transparent! text-[1rem]! text-ck-ink! outline-none placeholder:text-ck-faint lg:text-[0.9375rem]!"></div><div id="'+pre+'-state-list" role="listbox" aria-label="State" class="max-h-60 overflow-y-auto p-1 outline-none"></div>';var err=root.querySelector('p[id$="-error"]');root.insertBefore(panel,err);trig.setAttribute('aria-expanded','true');var inp=panel.querySelector('input');inp.addEventListener('input',function(){q=inp.value;act=0;draw()});inp.addEventListener('keydown',key);draw();inp.focus();d.addEventListener('pointerdown',outside)});
var FIELDS={name:'name',phone:'phone',line1:'line1',line2:'line2',city:'city',pincode:'pincode',stateCode:'state'};
var clear=function(){form.querySelectorAll('p[id$="-error"],p[role=alert]').forEach(function(p){p.remove()});form.querySelectorAll('[aria-invalid]').forEach(function(el){el.removeAttribute('aria-invalid');el.removeAttribute('aria-describedby')})};
var show=function(errs){clear();Object.keys(errs).forEach(function(k){if(k==='form'){var p=d.createElement('p');p.className='flex items-start gap-2 text-[0.8125rem] leading-snug text-ck-danger';p.setAttribute('role','alert');p.textContent=errs[k];submit.parentNode.parentNode.before(p);return}var f=FIELDS[k];if(!f)return;var el=d.getElementById(pre+'-'+f);if(!el)return;el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby',pre+'-'+f+'-error');var p=d.createElement('p');p.id=pre+'-'+f+'-error';p.className='flex items-start gap-1.5 text-[0.8125rem] leading-snug text-ck-danger';p.innerHTML=A;p.appendChild(d.createTextNode(errs[k]));(f==='state'?root:el.parentNode.parentNode).appendChild(p)})};
var pending=function(on){submit.disabled=on;cancel.disabled=on;if(on){submit.setAttribute('aria-busy','true');submit.innerHTML=P}else{submit.removeAttribute('aria-busy');submit.innerHTML=rest}};
var check=function(){var local={};if(!/^[1-9]\d{5}$/.test(d.getElementById(pre+'-pincode').value.trim()))local.pincode='Six digits, for example 110001';if(!sel.value)local.stateCode='Pick your state';if(Object.keys(local).length){show(local);return false}return true};
return {cancel:cancel,submit:submit,sel:sel,close:close,clear:clear,show:show,pending:pending,check:check}}"#;

/// The page's behaviour (vanilla; no React on this page).
const SCRIPT: &str = r#"var d=document,main=d.querySelector('.account-layout__main');if(!main)return;var base='/account/addresses';
var go=function(u){location.assign(u)};
var hb=main.querySelector('header button');if(hb)hb.addEventListener('click',function(){go(base+'?edit=new')});
var ul=main.querySelector('ul');
var busy=function(on){if(!ul)return;ul.className='grid gap-3 sm:gap-4 md:grid-cols-2 '+(on?'opacity-60 motion-safe:transition-opacity':'');if(on)ul.setAttribute('aria-busy','true');else ul.removeAttribute('aria-busy');ul.querySelectorAll('li > div button').forEach(function(b){b.disabled=on})};
var post=function(action,body){return fetch('/theme-actions/'+action,{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:body,credentials:'same-origin'}).then(function(r){if(!r.ok)throw 0;return r.json()})};
var quick=function(action,id){busy(true);post(action,'id='+encodeURIComponent(id)).then(function(j){if(j.location&&j.location!==base)go(j.location);else location.reload()}).catch(function(){location.reload()})};
if(ul)Array.prototype.forEach.call(ul.children,function(li,i){var id=I[i];if(!id||li.querySelector('form'))return;var bs=li.querySelectorAll(':scope > div:last-child > button');var last=bs[bs.length-1];
 bs[0].addEventListener('click',function(){go(base+'?edit='+id)});
 if(bs.length===3)bs[1].addEventListener('click',function(){quick('address-default',id)});
 last.addEventListener('click',function(){if(!confirm('Delete this address?'))return;quick('address-delete',id)})});
var form=main.querySelector('form[action="/theme-actions/address-save"]');if(!form)return;
var F=addressForm(form,O,C,S,A,P),cancel=F.cancel,clear=F.clear,show=F.show,pending=F.pending;
cancel.addEventListener('click',function(){go(base)});
var sw=form.querySelector('input[role=switch]');if(sw)sw.addEventListener('change',function(){sw.setAttribute('aria-checked',String(sw.checked))});
form.addEventListener('submit',function(e){e.preventDefault();if(!F.check())return;clear();pending(true);
 post('address-save',new URLSearchParams(new FormData(form)).toString()).then(function(j){if(j.ok){go(j.location);return}pending(false);if(j.location&&j.location.indexOf('/account/login')===0){go(j.location);return}show(j.errors||{})}).catch(function(){pending(false);form.submit()})});"#;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pages::data::customer::CustomerData;
    use crate::pages::data::db::Tx;
    use uuid::Uuid;

    const CASES: &str = include_str!("testdata/account_addresses_cases.json");
    const REACT_ACTION: &str = "action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"";
    const REPLAY: &str = "<script>addEventListener(\"submit\"";

    /// React's render as the plain page sends it: Sign out posts plainly, no form-replay script.
    fn plain(react: &str) -> String {
        let mut h = react.replace(REACT_ACTION, &format!("action=\"{}\" method=\"post\"", super::super::SIGN_OUT_ACTION));
        if let Some(i) = h.find(REPLAY) {
            h.truncate(i);
        }
        h
    }

    #[test]
    fn addresses_page_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 9);
        for c in &cases {
            let style = frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap());
            let got = main_html(c, &style);
            let want = plain(c["html"].as_str().unwrap());
            if got != want {
                let at = got.bytes().zip(want.bytes()).take_while(|(x, y)| x == y).count();
                let from = at.saturating_sub(150);
                panic!("{} differs at {at}:\n rust: {}\nreact: {}", c["name"], &got[from..(at + 150).min(got.len())], &want[from..(at + 150).min(want.len())]);
            }
        }
    }

    #[test]
    fn edit_opens_only_known_ids() {
        let ids = vec!["01a2a000-0000-7000-8000-000000000001".to_string()];
        assert_eq!(editing_of("edit=new", &ids).as_deref(), Some("new"));
        assert_eq!(editing_of("?edit=01a2a000-0000-7000-8000-000000000001", &ids).as_deref(), Some("01a2a000-0000-7000-8000-000000000001"));
        assert_eq!(editing_of("edit=01A2A000-0000-7000-8000-000000000001", &ids), None);
        assert_eq!(editing_of("edit=x", &ids), None);
        assert_eq!(editing_of("", &ids), None);
    }

    #[test]
    fn states_match_the_action_list() {
        for (c, n) in STATES {
            assert_eq!(crate::actions::checkout::gst::state_name(Some(c)), Some(n), "{c}");
        }
    }

    #[test]
    fn script_carries_the_ids() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let js = script(&cases[3]);
        assert!(js.contains("01a2a000-0000-7000-8000-000000000001"));
        assert!(!js.contains("</script"));
    }

    /// Real data on a throwaway copy (`ACCT_DB_CHECK=<dir>` with `<dir>/addresses.json`:
    /// `[{storeId, customerId, email, name, phone, query}]`, `DATABASE_URL` local): writes
    /// `<dir>/rust-addresses.json`. Skipped without the variable.
    #[test]
    fn db_check() {
        let Ok(dir) = std::env::var("ACCT_DB_CHECK") else { return };
        let Ok(text) = std::fs::read_to_string(format!("{dir}/addresses.json")) else { return };
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
        assert!(url.contains("@localhost:") || url.contains("@127.0.0.1:"), "local database only");
        let rows: Vec<Json> = serde_json::from_str(&text).unwrap();
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let mgr = deadpool_postgres::Manager::from_config(
                url.parse::<tokio_postgres::Config>().unwrap(),
                tokio_postgres::NoTls,
                deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast },
            );
            let pool = deadpool_postgres::Pool::builder(mgr).max_size(1).build().unwrap();
            let client = pool.get().await.unwrap();
            let mut out = vec![];
            for o in &rows {
                let store = Uuid::parse_str(o["storeId"].as_str().unwrap()).unwrap();
                let tx = Tx::begin(&client, store, None).await.unwrap();
                let row = tx.query("select preferences, apps from store where id = $1", &[&store]).await.unwrap();
                let prefs: Json = row[0].get::<_, Option<Json>>(0).unwrap_or(Json::Null);
                let apps: Option<Json> = row[0].get(1);
                let installed = crate::pages::render::islands::Apps::parse(apps.as_ref()).installed.clone();
                let theme: Json = tx.query("select settings from theme where role = 'main' limit 1", &[]).await.unwrap().first().and_then(|r| r.get::<_, Option<Json>>(0)).unwrap_or(Json::Null);
                let me = CustomerData {
                    id: Uuid::parse_str(o["customerId"].as_str().unwrap()).unwrap(),
                    email: o["email"].as_str().map(str::to_string),
                    name: o["name"].as_str().map(str::to_string),
                    phone: o["phone"].as_str().map(str::to_string),
                    accepts_marketing: false,
                    tags: vec![],
                    orders_count: 0,
                    total_spent: 0,
                    default_address: None,
                    addresses_count: 0,
                    orders: vec![],
                };
                let bits = super::super::StoreBits { preferences: &prefs, installed: &installed };
                let got = load(&tx, Some(&me), o["query"].as_str().unwrap_or(""), &bits, &theme).await.unwrap();
                tx.end().await;
                out.push(match got {
                    Ok((input, style)) => json!({ "customerId": o["customerId"], "input": input, "html": main_html(&input, &style), "script": script(&input) }),
                    Err(why) => json!({ "customerId": o["customerId"], "reason": why }),
                });
            }
            std::fs::write(format!("{dir}/rust-addresses.json"), serde_json::to_string_pretty(&out).unwrap()).unwrap();
        });
    }

}

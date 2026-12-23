# Meta App Review: `ads_read`

Prepared 23 Dec 2026 for the Koomerce Meta app. **Not submitted.** The owner presses Submit in
the Meta App Dashboard (App Review → Permissions and features → `ads_read` → Request).

Until Meta approves, the permission works in development mode for people with a role on the app
(admins, developers, testers), so the owner's own ad account can be connected and tested first.

## What we ask for

- `ads_read` only. No `ads_management`, no `business_management`, no page or Instagram publishing.
- Calls made (all `GET`, Graph API v26.0):
  - `/me/adaccounts?fields=id,name,currency,timezone_name`: the merchant picks
    which ad account belongs to their shop.
  - `/act_<id>/insights?level=ad&time_increment=1&fields=campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,clicks,inline_link_clicks,actions&action_attribution_windows=["7d_click"]`
  - `/act_<id>/campaigns?fields=id,name,effective_status,daily_budget,objective,start_time`
- Nothing is ever written back to Meta: no ads, budgets, campaigns or audiences are created,
  changed, paused or deleted.

## Use-case text (paste into "Tell us how you'll use this permission")

Koomerce is an e-commerce platform for small online shops in India. Shop owners run Facebook and
Instagram ads to bring shoppers to their own Koomerce store. Today they cannot see whether those
ads make money, because Meta's purchase count includes orders that were later cancelled, returned
or never paid (cash on delivery is common in India).

With `ads_read`, a shop owner connects their own ad account from Koomerce admin (Sales channels ›
Facebook › Ads results). Once a day, and when they press "Sync now", Koomerce reads that ad
account's daily spend, clicks and purchase counts per campaign, ad set and ad. Koomerce matches
this with the shop's real orders that followed an ad click within 7 days, counts cash-on-delivery
orders only once delivered, and subtracts refunds. The owner then sees ad spend (with 18% GST),
sales from ads, return per ₹1 spent, cost per order, and a plain budget hint (raise, keep or
lower), with a link to change the budget themselves in Ads Manager.

Koomerce only reads. It never creates, edits, pauses or deletes ads, campaigns or budgets, and it
reads only the ad account the shop owner picks. The data is shown only to that shop's staff,
stored per shop, and deleted when the owner disconnects.

## Screen recording steps (about 2 minutes)

Record on the live admin with a test shop whose ad account has at least a few days of spend.

1. Sign in to Koomerce admin. Open Sales channels › Social media › Meta, then the **Ads results**
   tab. Show the "Turn on ads results" page with its three steps and the "What we read" /
   "What we never do" cards.
2. Press **Allow in Facebook**. Show Meta's login dialog asking for "Read ads results"
   (`ads_read`). Continue and accept.
3. Back in Koomerce, show step 3: pick the ad account from the list and press **Use this account**.
4. Wait for the first sync (or press **More actions › Sync now**), then refresh. Show the overview:
   ad spend with the "before 18% GST" note, sales from ads, return per ₹1, cost per order,
   clicks, the daily chart and the campaigns table.
5. Point at **Budget hints** and the note "Hints only. Koomerce never changes your budgets."
6. Open **All campaigns**, then one campaign: show its ad sets, its ads, the orders it brought
   (paid, COD pending, refunded) and "Meta counted N purchases, we found M real orders".
7. Press **Change budget in Ads Manager** to show it opens Meta's own Ads Manager (we do not
   change budgets).
8. Back in Ads results, open **More actions › Disconnect ad account** and confirm, to show the
   owner can take access back at any time.

## Before submitting

- Business verification on the Meta Business portfolio is complete.
- Privacy policy URL on the app mentions ad performance data read with the owner's consent.
- Data deletion: disconnecting deletes the stored token and copied numbers
  (`disconnectMetaAds`); the existing data-deletion callback covers the rest.
- Optional: create a Facebook Login for Business configuration holding only `ads_read` and set
  `META_ADS_LOGIN_CONFIG_ID`; without it the login asks for `ads_read` by name.

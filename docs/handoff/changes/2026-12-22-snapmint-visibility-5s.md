# Snapmint eligibility check waits 5 s

Live log, 22 Dec 2026 06:15 UTC: after Snapmint allow-listed our server IP, the 403 was gone, but
the Visibility V2 call took more than 1.5 s, so it was cut off and checkout showed Snapmint without
an answer ("Snapmint did not answer in 1.5s").

`SNAPMINT_VISIBILITY_TIMEOUT_MS` is now 5 s. The check runs in the background while the shopper
fills in the form (`apps/storefront/src/lib/use-lender-visibility.ts`), and Snapmint stays
selectable while it runs, so a longer wait slows nothing. After release, check the storefront log
for "lender visibility check gave no answer": none for a real checkout means the answer arrived.

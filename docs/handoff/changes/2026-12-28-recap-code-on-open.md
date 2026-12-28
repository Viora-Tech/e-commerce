# Year recap: the thank-you code is made when the page opens

**Bug:** customers who were not in the recap send (joined after the send date, or no marketing
consent) saw the gift on the last slide with "Your code arrives with your recap message", but no
message or code ever came.

**Fix:** `loadRecap(storeId, token, { issueCode: true })` (the recap page only, not the share card
route) makes the customer's own code with `issueRecapCode` when the story has a gift and no code:
same deterministic code a send would make, one use, only that customer, ends on `codeEndsOn`.
Only signed `recap` links of real customers (not staff previews or samples). It runs in a
savepoint; a failure logs `[recap] code on open failed` and the page draws without the code.

Files: `apps/storefront/src/lib/recap-view.ts`, `apps/storefront/src/app/-r/[storeId]/[token]/page.tsx`.
Checked: storefront type check clean.

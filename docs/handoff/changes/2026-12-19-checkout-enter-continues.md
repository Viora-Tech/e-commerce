# Enter goes on to the next checkout step

Enter in a checkout field, which is also "Go" on a phone's keyboard, did nothing on every step before
Payment. The browser presses the form's first submit button, and that was the summary's greyed-out
Pay, which is disabled until the last step. This was also so in main (13dbf0562).

- `checkout-pay-button.tsx`: while Pay waits for the earlier steps it is `type="button"`, so Enter
  presses Continue (or Check code). On Payment it submits as before.
- No migration.

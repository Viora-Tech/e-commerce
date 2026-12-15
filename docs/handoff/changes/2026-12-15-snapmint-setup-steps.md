# Snapmint setup steps tick when they are done

**Bug:** on Apps > Snapmint > Connect, two of the three steps did not tick.
- "Paste your details below" ticked only while "Test connection" had just passed, so a reload or a
  switch between Live and Test cleared it even with the details saved.
- "Send Snapmint two things" ticked only once Snapmint was on at checkout. The two things are sent by
  email, which the admin cannot see, and Snapmint is turned on after that.

**Now** (`apps/admin/src/components/apps/snapmint/setup-steps.ts`):
- Pasting is done when the three details are saved for the shown mode, or a test just passed.
- Sending is done when the merchant presses the new "I have sent both" button (kept per store in this
  browser), or Snapmint is already on.
- Decentro's "test" step had the same reload problem and follows its saved keys now.

**Wording:** the page said checkout needs the server IP address. Snapmint confirmed on 23 and 26 Nov
2026 that only their visibility check needs it, so the English and Hindi text says that.

**Also:** the "Open Snapmint" link-button no longer logs Base UI's `nativeButton` warning.

**Tests:** `setup-steps.test.ts`; checked in Chrome on localhost.

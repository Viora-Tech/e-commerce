# Connect buttons are hidden on the page they open

- An app's "Finish setting this app up" banner no longer shows "Connect now" (or "Fix it") on the
  page that button opens. Pressing it there did nothing (owner, WhatsApp, 20 Dec 2026).
  `apps/admin/src/components/apps/app-shell.tsx`.
- WhatsApp's "Connect WhatsApp" in the app bar is hidden on its Connect and Settings pages, where
  the two real connect buttons are. `apps/admin/src/components/apps/whatsapp/connect-header-button.tsx`.

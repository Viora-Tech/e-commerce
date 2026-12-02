# Settings › Plan › Change plan runs wider

- The plan picker (`/settings/plan/change`) now uses the `detail` page width (75rem) instead of the
  settings column (52rem), like Shopify's plan picker, so the four plan cards sit side by side
  without squeezing. `SettingsFrame` has a `WIDE` list of routes for this.
- The price line in `PlanChooser` never wraps (`whitespace-nowrap`), so "₹14,999 / month" stays on
  one line.

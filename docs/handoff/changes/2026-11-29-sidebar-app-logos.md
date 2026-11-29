# Sidebar app rows show each app's own logo

Branch `feat/sidebar-app-logos`. Owner request, 29 Nov 2026: the sidebar's Apps rows used
black-and-white line icons; they now draw the app's coloured logo, the same files the App Store
and Installed apps show.

- Source: `APP_ICONS` (our own apps' tile icons, `public/app-icons`) then `APP_LOGOS`
  (third-party logos on a white tile, `public/app-logos`), both in `@commerce/core/app-logos`.
- New `apps/admin/src/components/nav-app-logo.tsx`: a 1rem box like the old icon (labels stay
  aligned), 1.125rem rounded logo inside, a faint ring in dark mode. No logo file: the old lucide
  icon.
- `NavItem.appId` (data/navigation.ts) is set only on installed-app rows in `withAppRows`
  (admin-sidebar.tsx); `nav-section.tsx` draws `NavAppLogo` for those. "View more" and every
  other row are unchanged.

Apps on dev with no logo file (still show the line icon): Loyalty points (`loyalty`), Snapmint
(`snapmint`), ShipGlobal (`shipglobal`). Social posting and Cart drawer are not on dev; add their
icon to `APP_ICONS` + `public/app-icons` when they land. `public/app-logos/amazon-shipping.svg`
exists but has no `APP_LOGOS` entry (that app is not on dev yet).

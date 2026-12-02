# Discover themes: real preset pictures

**What changed:** Online Store › Themes › Discover themes shows a square picture of each preset's storefront (Waimers, Minimal, Bold, Soft) instead of the CSS-drawn mock, like Shopify's theme store cards. Name, "by Koomerce" and Add stay below; the "Bring your Shopify theme" tile is unchanged.

**Files:** `apps/admin/src/components/themes/discover-themes.tsx`, `apps/admin/public/themes/presets/<id>.webp` (AI-made pictures, 800×800 WebP, 37–67 KB each), copy `presetPreviewAlt` in `data/themes.ts` + `data/hi/themes.ts`.

**Why:** owner asked for real pictures (AI-generated) rather than the drawn layout.

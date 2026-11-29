# Search listing previews: Google-blue title

Owner, 30 Nov 2026: make the title in every "Search engine listing" preview blue, like Google.

- All four previews now use the `text-link` token (blue in light and dark) for the title:
  blog post (`blog/article-seo-card.tsx`), collection (`collections/collection-seo-card.tsx`),
  product (`products/seo-card.tsx`, already blue) and Preferences home page
  (`preferences/preferences-previews.tsx`, was `text-info`).
- The Pages SEO card has no preview, so it is unchanged.

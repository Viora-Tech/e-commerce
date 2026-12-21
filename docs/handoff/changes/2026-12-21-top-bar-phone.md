# Admin top bar fits on a phone

On a phone the search hint ("Search or ask AI ...") did not shrink and ran under the Ask AI button.
The search button is now a container: with under 14rem of room it shows only "Search", under 4rem
only its icon. Below the `sm` width Ask AI in the bar is its icon alone (its name is still read out).

Files: `apps/admin/src/components/layout/top-bar.tsx`, `top-bar-search-text.tsx`.
Looked at on localhost at 320, 360, 390, 430, 700, 768 and 1100 px wide; desktop looks as before.

# Storefront: a limit for first-load scripts (21 Dec 2026)

- `apps/storefront/scripts/page-size/js.mjs` reads `.next` and adds up, compressed, the scripts home,
  collection, product, cart and checkout need before their own sections. Limits are some 15% above
  the build of 20 Dec: 245, 255, 265, 250 and 440 KB.
- The storefront Dockerfile runs it after `next build`. Over the limit, the image build stops and the
  running shop is not replaced. `PAGE_SIZE_CHECK=0` (build arg) skips it.
- `bun run check:page-size` shows it too when a production build exists on the computer.
- Checked against the local build of 20 Dec, and that a too low limit fails. The Docker step itself first
  runs with the next release.

# worker-rs image carries the TS render step (31 Dec)

Branch `feat/worker-rs-render-in-image` (from `origin/dev`). No job is turned on: `RUST_WORKER_JOBS`
is unchanged and still decides everything.

## What changed

- `apps/worker-rs/render/build.ts` (new): bundles `render/render.ts` (+ `money.ts`, `storage.ts`
  and all they import: packages, apps/worker, the apps) into one `render.js` (about 16.5 MB), and
  copies sharp beside it (`node_modules/sharp`, `@img/*` with libvips, `detect-libc`, `semver`).
  Two bundler plugins: bare imports of `render/*.ts` resolve from `apps/worker` (render/ has no
  package.json), and pdfkit's `createRequire(import.meta.url)('#standard-fonts/..')` becomes a plain
  `require` so its 14 standard fonts are bundled. That last one is the failure that made
  apps/worker give up bundling ("Cannot find module '#standard-fonts/Helvetica'"); without the
  plugin the bundled invoice PDF still fails exactly like that, with it the PDFs are byte-equal.
- `apps/worker-rs/render/render.ts`: two runtime-computed imports the bundler could not see
  (`ioredis` through `createRequire`, `web-push` through `Bun.resolveSync`) now try a plain
  `import()` first and fall back to the old lookup. `bun render.ts` from a checkout behaves as
  before (the plain import does not resolve from render/, so the old path runs).
- `apps/worker-rs/Dockerfile`: new stages `bun` (oven/bun:1.4.3-debian, same Bun as apps/worker),
  `render-pruner` (`turbo prune @commerce/worker`) and `render-builder` (production install, the
  bundle, invoice fonts, pincode file, a self-test that answers one request). The run image adds
  `/usr/local/bin/bun` and `/opt/render`, and sets `RENDER_CMD`, `RENDER_ARGS="--no-env-file
  --no-install"`, `RENDER_SCRIPT=/opt/render/render.js`, `INVOICE_FONTS_DIR`,
  `PINCODE_DIRECTORY_PATH`. Still distroless, no shell, non-root.
- `.github/workflows/platform-koomerce.yml`: only the change filter. worker-rs now also rebuilds
  when `apps/worker/**`, `packages/**`, `patches/**`, `package.json`, `bun.lock`, `turbo.json` or
  `commerce.config.ts` change, because the image now holds that TS code; otherwise its render step
  would fall behind the TS worker. The build step itself is unchanged.
- `apps/worker-rs/tools/render-parity.ts` (new): sends the same requests to `bun render.ts` and to
  the bundle and compares every answer byte for byte. `--fake-db` runs the database cases up to
  their first query; `--db <url>` (a throwaway copy, money ops write) runs them fully.

## Why not one executable

`bun build --compile` was tried first: an executable cannot load a package from disk, and sharp's
native addon and libvips must stay files, so image work (media, imports, social pictures) would
break. Bun + bundle is the same size (the executable is the Bun binary plus the bundle).

## Checked

- Parity (Windows, the worktree's sources with wt-spa's node_modules, same lockfile):
  `--fake-db`: all 404 answers the same (emailPlain 133, whatsapp 132, email 66, composeReport 6,
  returnsLink 7, automationSteps 6, inboxTemplate 10, marketingWhatsapp 2, switchable 1,
  webPushRequest 3 by shape, every other op up to its first query, money ops included).
- The built image (local `docker build`, then `docker run --rm` with no secrets): the parity tool
  with `--b-cmd` running `/opt/render/render.js` inside the image against the Windows script, all
  404 answers the same. Invoice PDFs (tax invoice, credit note, pdf-lib merge) and sharp JPEGs:
  byte-equal between the Windows script, the Windows bundle and the bundle inside the image. Without
  the pdfkit plugin the bundled PDF fails ("Cannot find module '#standard-fonts/Helvetica'").
- Image size (uncompressed layers): about 51 MB before (distroless base + worker-rs 23.3 MB), about
  183 MB after (+ Bun 89 MB, + /opt/render 42.8 MB: render.js 15.9 MB, sharp + libvips, fonts 5.9
  MB). Compressed about 77 MB. The bundling step itself takes about 1 s; the new peak is the
  production `bun install` in the render-builder stage (the same install apps/worker's image runs).
- Not run: the database cases against real data (local Postgres was down), the parity harness
  (tools/parity/run.py) with `RENDER_SCRIPT` pointed at the bundle. Do that before turning a job on
  that runs from the image.

## Left

- Port the money ops (render/money.ts) to Rust: not started; they wrap `cancelOrder`, gateway
  status checks, courier booking and billing, and need a database for parity.
- `theme-convert` still needs the storefront-rs binary, which this image does not carry.

# Worker image security fixes: Alpine refresh + npm overrides (10 Dec)

Committed on `dev`, not released. The image scan of `ghcr.io/viora-tech/e-commerce-worker`
flagged dbus, ws, glob, minimatch and css-what.

## Alpine packages (dbus 1.16.2-r2 → 1.16.6-r0)

- Root cause: the runner stage's `RUN apk upgrade --no-cache` never changes as text, so the
  GitHub Actions layer cache (`cache-from: type=gha`) reused an old layer and new Alpine fixes
  never landed, even though `oven/bun:1.4.3-alpine` (Alpine 3.24) already serves the fix.
- `apps/worker/Dockerfile`: one `RUN` that adds ffmpeg and then runs `apk upgrade` (upgrade after
  add, so ffmpeg's own dependencies such as dbus-libs are upgraded), led by `ARG APK_REFRESH=`
  which the RUN references, so a new value rebuilds the layer.
- `apps/admin/Dockerfile`, `apps/storefront/Dockerfile`: same cache problem in their runner
  stage (`alpine:3.22`, separate `RUN apk upgrade --no-cache`); now `ARG APK_REFRESH=` + the
  upgrade in one RUN. Their `apk add libstdc++ libgcc` stays where it was.
- `.github/workflows/platform-koomerce.yml`: all three build steps pass
  `build-args: "APK_REFRESH=${{ github.run_id }}"`. Only the runner stage after that ARG
  rebuilds each run (the COPYs that follow are cheap); install and build stages keep their cache.
- Left: Rust crate warnings (anyhow, core2, crossbeam-epoch, paste, rand, rustix) come from
  Alpine's `rav1e-libs` 0.8.1, pulled in by ffmpeg. No newer Alpine package exists.

## npm overrides (root `package.json`)

`ws 8.23.0`, `glob 14.0.6`, `minimatch 11.0.8`, `css-what 8.1.0`. `bun.lock` has one copy of each
(the nested `miniflare/ws@8.21.0` and `svgo/css-what@7.0.0` entries are gone).

- css-what 8 is ESM-only (v8.0.0), plus parser fixes and the two stack-overflow advisories
  (v8.1.0). Its consumers `css-select@5.2.2` and `cheerio-select@2.1.0` `require('css-what')`
  and use only `parse`, `isTraversal`, `SelectorType`, `AttributeAction`, all still named
  exports. `require()` of an ESM package works in Bun and in Node 22.12+ (images use Node
  22.23.4). This chain is runtime: `mjml` → `mjml-core` → `juice` / `cheerio` (email design
  compile in `packages/core/src/marketing/email-design-compile.ts`).
- glob 14 / minimatch 11: minimatch drops `makeRe`, `AST`, `debug`; glob renames
  `isRegExp`/`testRegExp` and returns arrays from walkers. Consumers use only `glob.sync`,
  `globSync`, `glob()`, `hasMagic` (mjml-cli, js-beautify CLI, @sentry/bundler-plugins, which is
  off here: `sourcemaps.disable`), and `minimatch()`, `match`, `Minimatch`, `escape`
  (mjml-cli watch, editorconfig, @ts-morph/common). None use the removed APIs.

## Checks run

- `packages/core`: `bunx vitest run src/marketing/email-design.test.ts` 14/14 passed.
- Smoke: MJML with `<mj-style inline>` through `compileEmailDesign` (Bun) and `mjml` + `juice`
  (Node 22.23.4): styles inlined; css-select resolves css-what 8.1.0.
- `apps/worker`: `bunx tsc --noEmit -p .` clean.
- Local `docker build -f apps/worker/Dockerfile --build-arg APK_REFRESH=test`: built;
  image has `dbus-libs-1.16.6-r0`, ws 8.23.0, glob 14.0.6, minimatch 11.0.8, css-what 8.1.0;
  MJML inlining works inside the image; ffmpeg 8.1.4 runs.

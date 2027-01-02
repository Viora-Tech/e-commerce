#!/usr/bin/env bash
# Builds a scratch folder that runs gen_checkout_page.tsx (the checkout form's server HTML, Rust
# checkout step 10): a copy of the storefront sources, every workspace package's sources, these
# stubs, one stub per server-action module, and a tsconfig whose paths name the packages'
# exports and an installed React (NODE_MODULES, default: the main checkout's node_modules).
#   checkout_page_stubs/setup.sh <scratch dir> && cd <scratch dir> && bun --no-env-file gen-checkout-page.tsx out.json
set -euo pipefail
dir=${1:?scratch dir}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../../../.." && pwd)
main=${MAIN_CHECKOUT:-E:/Viora-Tech/e-commerce/main}
mkdir -p "$dir/sf" "$dir/pk" "$dir/stubs" "$dir/actions"
cp -r "$repo/apps/storefront/src/." "$dir/sf/"
for p in "$repo"/packages/*/; do
  name=$(basename "$p")
  [ -d "$p/src" ] || continue
  mkdir -p "$dir/pk/$name"
  cp -r "$p/src" "$dir/pk/$name/src"
  cp "$p/package.json" "$dir/pk/$name/"
done
cp "$here"/*.ts "$here"/*.tsx "$here"/*.cjs "$dir/stubs/"
# `@commerce/core/registries` reads the repo's plugin list; nothing here draws a plugin.
echo "module.exports = require('./stubs/server-root.cjs')" > "$dir/commerce.config.js"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_checkout_page.tsx" > "$dir/gen-checkout-page.tsx"
# Every 'use server' module becomes plain async functions of the same names: nothing reaches a
# database, a gateway or a courier while the page is drawn.
for f in "$dir"/sf/lib/*.ts; do
  head -1 "$f" | grep -q "^'use server'" || continue
  base=$(basename "$f" .ts)
  {
    echo "// Stub of @/lib/$base: a server action module, never called while drawing."
    grep -oE '^export (async )?function [A-Za-z0-9_]+' "$f" | awk '{print "export const " $NF " = async (..._a: unknown[]): Promise<any> => null"}' || true
    grep -oE '^export const [A-Za-z0-9_]+' "$f" | awk '{print "export const " $3 " = async (..._a: unknown[]): Promise<any> => null"}' || true
  } > "$dir/actions/$base.ts"
  # In place too: hooks import their actions by relative path.
  cp "$dir/actions/$base.ts" "$f"
done
NM="$main/node_modules" MAIN="$main" DIR="$dir" bun --no-env-file -e '
const fs = require("node:fs"), path = require("node:path")
const dir = process.env.DIR, main = process.env.MAIN
const paths = {}
for (const name of fs.readdirSync(`${dir}/pk`)) {
  const pj = JSON.parse(fs.readFileSync(`${dir}/pk/${name}/package.json`, "utf8"))
  const exp = pj.exports ?? {}
  for (const [k, v] of Object.entries(exp)) {
    const target = typeof v === "string" ? v : (v.import ?? v.default ?? v.types)
    if (typeof target !== "string" || !/\.(ts|tsx)$/.test(target)) continue
    const spec = k === "." ? pj.name : `${pj.name}/${k.slice(2)}`
    paths[spec] = [`./pk/${name}/${target.replace(/^\.\//, "")}`]
  }
}
for (const f of fs.readdirSync(`${dir}/actions`)) paths[`@/lib/${f.replace(/\.ts$/, "")}`] = [`./actions/${f}`]
// Server-side packages: only their roots, which shared lib files import for code never run here.
for (const root of ["core", "db", "queue", "config", "observability", "auth", "api", "ai", "payments", "notifications", "invoices", "shipping", "backup", "dates"])
  paths[`@commerce/${root}`] = ["./stubs/server-root.cjs"]
for (const bare of ["bullmq", "better-auth", "evlog", "ioredis", "postgres", "drizzle-orm", "next/headers", "next/server", "next/cache"])
  paths[bare] = paths[`${bare}/*`] = ["./stubs/server-root.cjs"]
for (const pkg of ["observability", "queue", "db", "auth"]) paths[`@commerce/${pkg}/*`] = ["./stubs/server-root.cjs"]
Object.assign(paths, {
  "next/navigation": ["./stubs/next-navigation.ts"],
  "server-only": ["./stubs/server-only.ts"],
  "@commerce/blocks": ["./stubs/blocks.ts"],
  "@commerce/blocks/loyalty": ["./stubs/loyalty.ts"],
  "@commerce/blocks/phone-input-lazy": ["./pk/blocks/src/components/store-phone-input-lazy.tsx"],
  "input-otp": ["./stubs/input-otp.tsx"],
  "react": [`${main}/apps/storefront/node_modules/react`],
  "react/*": [`${main}/apps/storefront/node_modules/react/*`],
  "react-dom/*": [`${main}/apps/storefront/node_modules/react-dom/*`],
  "@/*": ["./sf/*"],
  "*": [
    `${main}/apps/storefront/node_modules/*`,
    `${main}/packages/blocks/node_modules/*`,
    `${main}/packages/core/node_modules/*`,
    `${main}/packages/money/node_modules/*`,
    `${main}/node_modules/*`,
  ],
})
fs.writeFileSync(`${dir}/tsconfig.json`, JSON.stringify({ compilerOptions: { jsx: "react-jsx", baseUrl: ".", paths } }, null, 2))
'
echo "ready: $dir"

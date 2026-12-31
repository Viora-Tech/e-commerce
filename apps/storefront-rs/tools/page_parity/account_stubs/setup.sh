#!/usr/bin/env bash
# Builds a scratch folder that runs gen_account_orders.tsx: copies of the storefront sources it
# draws, the core branding and money helpers, these stubs, and a tsconfig whose paths name an
# installed React, React DOM and Next (NODE_MODULES, default: the main checkout's storefront).
#   account_stubs/setup.sh <scratch dir> && cd <scratch dir> && bun --no-env-file gen-account-orders.tsx out.json
set -euo pipefail
dir=${1:?scratch dir}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../../../.." && pwd)
nm=${NODE_MODULES:-E:/Viora-Tech/e-commerce/main/apps/storefront/node_modules}
mkdir -p "$dir/sf" "$dir/core/checkout" "$dir/core/theme" "$dir/money" "$dir/stubs" "$dir/loyalty"
cp -r "$repo/apps/storefront/src/." "$dir/sf/"
cp "$repo/packages/core/src/checkout/branding-vars.ts" "$dir/core/checkout/"
cp "$repo/packages/core/src/theme/contrast.ts" "$repo/packages/core/src/theme/fonts.ts" "$dir/core/theme/"
cp -r "$repo/packages/money/src" "$dir/money/src"
cp "$repo/packages/blocks/src/money.ts" "$dir/money/blocks-money.ts"
# The real `nextRewardOf` / `pointsWorthPaise` (its only import is type-only).
cp "$repo/packages/blocks/src/components/loyalty/loyalty-math.ts" "$dir/loyalty/"
cp "$here"/*.ts "$here"/*.tsx "$dir/stubs/"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_orders.tsx" > "$dir/gen-account-orders.tsx"
cat > "$dir/tsconfig.json" <<JSON
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "baseUrl": ".",
    "paths": {
      "react": ["$nm/react"],
      "react/*": ["$nm/react/*"],
      "react-dom/*": ["$nm/react-dom/*"],
      "next/link": ["$nm/next/link.js"],
      "next/navigation": ["./stubs/next-navigation.ts"],
      "@commerce/core": ["./stubs/commerce-core.ts"],
      "@commerce/core/checkout-settings": ["./core/checkout/branding-vars.ts"],
      "@commerce/blocks": ["./money/blocks-money.ts"],
      "@commerce/blocks/loyalty": ["./loyalty/loyalty-math.ts"],
      "@commerce/money": ["./money/src/index.ts"],
      "@commerce/plugin-reviews/schema": ["./stubs/reviews-schema.ts"],
      "@commerce/plugin-reviews/settings": ["./stubs/reviews-settings.ts"],
      "drizzle-orm": ["./stubs/drizzle-orm.ts"],
      "@/lib/customer-session": ["./stubs/customer-session.ts"],
      "@/lib/db": ["./stubs/db.ts"],
      "@/lib/loyalty-view": ["./stubs/loyalty-view.ts"],
      "@/lib/seo": ["./stubs/seo.ts"],
      "@/lib/store-context": ["./stubs/store-context.ts"],
      "@/lib/account": ["./stubs/account.ts"],
      "@/lib/template-render": ["./stubs/template-render.tsx"],
      "@/lib/account-actions": ["./stubs/account-actions.ts"],
      "@/*": ["./sf/*"]
    }
  }
}
JSON
echo "ready: $dir"

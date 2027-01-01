#!/usr/bin/env bash
# Builds a scratch folder that runs gen_thank_you.tsx: copies of the storefront sources it draws,
# the core branding and money helpers, these stubs, and a tsconfig whose paths name an installed
# React and React DOM (NODE_MODULES, default: the main checkout's storefront).
#   thank_you_stubs/setup.sh <scratch dir> && cd <scratch dir> && bun --no-env-file gen-thank-you.tsx out.json
#   (and gen-invoice.tsx invoice.json for the draft invoice link page)
set -euo pipefail
dir=${1:?scratch dir}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../../../.." && pwd)
nm=${NODE_MODULES:-E:/Viora-Tech/e-commerce/main/apps/storefront/node_modules}
mkdir -p "$dir/sf" "$dir/core/checkout" "$dir/core/theme" "$dir/core/order" "$dir/core/payments" "$dir/money" "$dir/stubs" "$dir/payments"
cp -r "$repo/apps/storefront/src/." "$dir/sf/"
cp "$repo/packages/core/src/checkout/branding-vars.ts" "$dir/core/checkout/"
cp "$repo/packages/core/src/theme/contrast.ts" "$repo/packages/core/src/theme/fonts.ts" "$dir/core/theme/"
cp "$repo/packages/core/src/order/draft-ref.ts" "$dir/core/order/"
cp "$repo/packages/core/src/payments/shopper-paid.ts" "$dir/core/payments/"
cp "$repo/packages/payments/src/failure-reasons.ts" "$dir/payments/"
cp -r "$repo/packages/money/src" "$dir/money/src"
cp "$repo/packages/blocks/src/money.ts" "$dir/money/blocks-money.ts"
cp "$here"/*.ts "$dir/stubs/"
# `formatDeliveryRange` alone, as the shipping package writes it.
awk '/^export function formatDeliveryRange/,/^}/' "$repo/packages/shipping/src/delivery-date.ts" > "$dir/stubs/delivery-range.ts"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_thank_you.tsx" > "$dir/gen-thank-you.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_invoice.tsx" > "$dir/gen-invoice.tsx"
cat > "$dir/tsconfig.json" <<JSON
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "baseUrl": ".",
    "paths": {
      "react": ["$nm/react"],
      "react/*": ["$nm/react/*"],
      "react-dom/*": ["$nm/react-dom/*"],
      "next/navigation": ["./stubs/next-navigation.ts"],
      "server-only": ["./stubs/server-only.ts"],
      "qrcode": ["./stubs/qrcode.ts"],
      "@commerce/blocks": ["./stubs/blocks.ts"],
      "@commerce/money": ["./money/src/index.ts"],
      "@commerce/shipping": ["./stubs/shipping.ts"],
      "@commerce/core/checkout-rules": ["./core/checkout/branding-vars.ts"],
      "@commerce/core/order-status": ["./stubs/order-status.ts"],
      "@commerce/core/draft-number": ["./core/order/draft-ref.ts"],
      "@commerce/core/shopper-paid": ["./core/payments/shopper-paid.ts"],
      "@commerce/payments/failure-reasons": ["./payments/failure-reasons.ts"],
      "@/lib/payment-actions": ["./stubs/payment-actions.ts"],
      "@/*": ["./sf/*"]
    }
  }
}
JSON
echo "ready: $dir"

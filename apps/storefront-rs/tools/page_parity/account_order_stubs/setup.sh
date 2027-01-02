#!/usr/bin/env bash
# Builds a scratch folder that runs gen_account_order.tsx: a copy of apps/storefront/src with the
# parts Rust hands back swapped for throwing stubs, the core branding and money helpers, the
# account stubs plus these, and a tsconfig naming an installed React, React DOM and Next
# (NODE_MODULES, default: the main checkout's storefront).
#   account_order_stubs/setup.sh <scratch dir> && cd <scratch dir> && bun --no-env-file gen-account-order.tsx out.json
set -euo pipefail
dir=${1:?scratch dir}
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../../../.." && pwd)
nm=${NODE_MODULES:-E:/Viora-Tech/e-commerce/main/apps/storefront/node_modules}
# The phone picker's packages (the Profile page): installed beside `@commerce/blocks` and `@commerce/phone`.
bnm=${BLOCKS_NODE_MODULES:-E:/Viora-Tech/e-commerce/main/packages/blocks/node_modules}
pnm=${PHONE_NODE_MODULES:-E:/Viora-Tech/e-commerce/main/packages/phone/node_modules}
mkdir -p "$dir/sf" "$dir/core/checkout" "$dir/core/theme" "$dir/money" "$dir/stubs"
cp -r "$repo/apps/storefront/src/." "$dir/sf/"
mkdir -p "$dir/blocks" "$dir/phone"
cp "$repo/packages/blocks/src/components/store-phone-input-lazy.tsx" "$repo/packages/blocks/src/components/store-phone-input.tsx" "$dir/blocks/"
cp "$repo/packages/phone/src/index.ts" "$dir/phone/index.ts"
cp "$repo/packages/core/src/checkout/branding-vars.ts" "$dir/core/checkout/"
cp "$repo/packages/core/src/theme/contrast.ts" "$repo/packages/core/src/theme/fonts.ts" "$dir/core/theme/"
cp "$repo/packages/core/src/returns/reasons.ts" "$dir/core/"
cp "$repo/packages/core/src/accounts/patterns.ts" "$dir/core/account-patterns.ts"
cp -r "$repo/packages/money/src" "$dir/money/src"
cp "$repo/packages/blocks/src/money.ts" "$dir/money/blocks-money.ts"
cp "$here/../account_stubs/"*.ts "$here/../account_stubs/"*.tsx "$dir/stubs/"
cp "$here"/*.ts "$here"/*.tsx "$dir/stubs/"
# The real `formatDeliveryRange` and `gstRowsToShow`, alone.
awk '/^export function formatDeliveryRange/,/^}/' "$repo/packages/shipping/src/delivery-date.ts" > "$dir/stubs/shipping.ts"
awk '/^export function gstRowsToShow/,/^}$/' "$repo/packages/core/src/tax/gst.ts" > "$dir/stubs/gst.ts"
awk '/^export function returnTimeline/,/^}$/' "$repo/packages/core/src/returns/policy.ts" | sed 's/(r: ReturnTimes): TimelineStep\[\]/(r: any): { key: string; at: Date | string | null; done: boolean }[]/; s/: TimelineStep = /: { key: string; at: Date | string | null; done: boolean } = /' > "$dir/stubs/returns-timeline.ts"
grep -q "export function returnTimeline" "$dir/stubs/returns-timeline.ts" || { echo "returnTimeline not found"; exit 1; }
# The real `balanceOwed`, `balancePayBy` and `depositIsNonRefundable` for the real `balanceView`
# (`lib/preorder.ts`), after the case-driven core stub.
{
  echo
  awk '/^export function balanceOwed/,/^}/' "$repo/packages/core/src/preorder/balance.ts"
  awk '/^export const defaultPreorderStoreSettings/,/^}/' "$repo/packages/core/src/preorder/store-settings.ts"
  awk '/^export const depositIsNonRefundable/,/cancel_keep/' "$repo/packages/core/src/preorder/store-settings.ts"
  grep '^const DAY_MS' "$repo/packages/core/src/preorder/store-settings.ts"
  awk '/^export function balancePayBy/,/^}/' "$repo/packages/core/src/preorder/store-settings.ts"
  echo '// zod is not here: the cases keep valid settings, the defaults fill what they leave out.'
  echo 'export const parsePreorderStoreSettings = (raw: unknown) => ({ ...defaultPreorderStoreSettings, ...(raw && typeof raw === "object" ? raw : {}) })'
  echo 'export const cartDepositLaterPaise = () => 0'
} >> "$dir/stubs/commerce-core.ts"
for fn in balanceOwed defaultPreorderStoreSettings depositIsNonRefundable DAY_MS balancePayBy; do
  grep -q "$fn" "$dir/stubs/commerce-core.ts" || { echo "$fn not found"; exit 1; }
done
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_order.tsx" > "$dir/gen-account-order.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_store_credit.tsx" > "$dir/gen-account-store-credit.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_addresses.tsx" > "$dir/gen-account-addresses.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_points.tsx" > "$dir/gen-account-points.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_profile.tsx" > "$dir/gen-account-profile.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_privacy.tsx" > "$dir/gen-account-privacy.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_return.tsx" > "$dir/gen-account-return.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_exchange.tsx" > "$dir/gen-account-exchange.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_warranty.tsx" > "$dir/gen-account-warranty.tsx"
sed 's#../../../storefront/src/#./sf/#' "$here/../gen_account_request.tsx" > "$dir/gen-account-request.tsx"
# The request page: the real `feeDue` and `aftercareTimeline` (with their types and `step`), and
# the claim chat's `CLAIM_MESSAGE_MAX` and `claimStatusLines`, alone.
awk '/^export const feeDue/{on=1} on{print} on&&/^export function aftercareTimeline/{fn=1} fn&&/^}$/{exit}' "$repo/packages/core/src/returns/aftercare-rules.ts" > "$dir/stubs/aftercare-timeline.ts"
grep -q "export function aftercareTimeline" "$dir/stubs/aftercare-timeline.ts" || { echo "aftercareTimeline not found"; exit 1; }
{
  grep '^export const CLAIM_MESSAGE_MAX' "$repo/packages/core/src/returns/claim-message-rules.ts"
  awk '/^const SETTLED/,/^}$/' "$repo/packages/core/src/returns/claim-message-rules.ts"
  awk '/^export function claimStatusLines/,/^}$/' "$repo/packages/core/src/returns/claim-message-rules.ts"
} > "$dir/stubs/claim-rules.ts"
grep -q "export function claimStatusLines" "$dir/stubs/claim-rules.ts" || { echo "claimStatusLines not found"; exit 1; }
# The chat's "Today" and "Yesterday" read the case's clock (`now`), not the machine's.
sed -i "s#groupByDay(entries, timeZone, new Date(), copy)#groupByDay(entries, timeZone, new Date((globalThis as { __acct?: { now?: string } }).__acct?.now ?? Date.now()), copy)#" "$dir/sf/components/account/claim-messages.tsx"
grep -q "__acct?.now" "$dir/sf/components/account/claim-messages.tsx" || { echo "claim-messages: clock not found"; exit 1; }
# The return form's upload limit (`RETURN_PHOTO_MAX_BYTES`), alone.
grep '^export const RETURN_PHOTO_MAX_BYTES' "$repo/packages/storage/src/keys.ts" > "$dir/stubs/storage-keys.ts"
# The address book opens with the case's form open (`editing`), as a click would leave it.
sed -i "s#useState<string | 'new' | null>(null)#useState<string | 'new' | null>((globalThis as { __acct?: { editing?: string } }).__acct?.editing ?? null)#" "$dir/sf/components/account/address-book.tsx"
grep -q "__acct?.editing" "$dir/sf/components/account/address-book.tsx" || { echo "address-book: editing hook not found"; exit 1; }
# The claim upload helper reaches the server actions by a relative path: send it to the stub too.
sed -i "s#from './aftercare-actions'#from '@/lib/aftercare-actions'#" "$dir/sf/lib/upload-claim-file.ts"
grep -q "from '@/lib/aftercare-actions'" "$dir/sf/lib/upload-claim-file.ts" || { echo "upload-claim-file: import not found"; exit 1; }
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
      "next/headers": ["./stubs/next-headers.ts"],
      "server-only": ["./stubs/server-only.ts"],
      "@commerce/config": ["./stubs/config.ts"],
      "@commerce/core": ["./stubs/commerce-core.ts"],
      "@commerce/core/registries": ["./stubs/registries.ts"],
      "@commerce/core/gst": ["./stubs/gst.ts"],
      "@commerce/core/returns": ["./stubs/returns-timeline.ts"],
      "@commerce/core/return-reasons": ["./core/reasons.ts"],
      "@commerce/core/account-patterns": ["./core/account-patterns.ts"],
      "@commerce/core/checkout-settings": ["./core/checkout/branding-vars.ts"],
      "@commerce/db": ["./stubs/db-package.ts"],
      "@commerce/shipping": ["./stubs/shipping.ts"],
      "@commerce/blocks": ["./money/blocks-money.ts"],
      "@commerce/money": ["./money/src/index.ts"],
      "drizzle-orm": ["./stubs/drizzle-orm.ts"],
      "@/lib/customer-session": ["./stubs/customer-session.ts"],
      "@/lib/db": ["./stubs/db.ts"],
      "@/lib/store-context": ["./stubs/store-context.ts"],
      "@/lib/account": ["./stubs/account.ts"],
      "@/lib/account-reviews": ["./stubs/account-reviews.ts"],
      "@/lib/account-review-actions": ["./stubs/never.tsx"],
      "@/lib/self-service-actions": ["./stubs/never.tsx"],
      "@/lib/balance-actions": ["./stubs/never.tsx"],
      "qrcode": ["$nm/qrcode"],
      "@commerce/ui/lib/utils": ["$nm/@commerce/ui/src/lib/utils.ts"],
      "@commerce/ui/shadcn/dialog": ["./stubs/closed-dialog.tsx"],
      "@commerce/ui/shadcn/input": ["./stubs/closed-dialog.tsx"],
      "@commerce/ui/shadcn/textarea": ["./stubs/closed-dialog.tsx"],
      "@commerce/ui/shadcn/radio-group": ["./stubs/closed-dialog.tsx"],
      "@/lib/order-aftercare": ["./stubs/order-aftercare.ts"],
      "@/lib/payments": ["./stubs/payments.ts"],
      "@/lib/markets": ["./stubs/never.tsx"],
      "@/lib/template-render": ["./stubs/template-render.tsx"],
      "@/lib/account-actions": ["./stubs/never.tsx"],
      "@/lib/loyalty-view": ["./stubs/loyalty-view.ts"],
      "@commerce/blocks/loyalty": ["./stubs/blocks-loyalty.tsx"],
      "@/lib/seo": ["./stubs/seo.ts"],
      "@commerce/blocks/phone-input-lazy": ["./blocks/store-phone-input-lazy.tsx"],
      "@commerce/phone": ["./phone/index.ts"],
      "react-phone-number-input": ["$bnm/react-phone-number-input"],
      "react-phone-number-input/*": ["$bnm/react-phone-number-input/*"],
      "libphonenumber-js/*": ["$pnm/libphonenumber-js/*"],
      "@commerce/core/customer-accounts": ["./stubs/customer-accounts.ts"],
      "@/lib/shopper-login": ["./stubs/shopper-login.ts"],
      "@/lib/sign-in-methods": ["./stubs/sign-in-methods.ts"],
      "@/lib/login-actions": ["./stubs/never.tsx"],
      "@/lib/privacy-actions": ["./stubs/never.tsx"],
      "@simplewebauthn/browser": ["./stubs/never.tsx"],
      "@/lib/return-actions": ["./stubs/never.tsx"],
      "@/lib/aftercare-actions": ["./stubs/never.tsx"],
      "@/lib/claim-message-actions": ["./stubs/never.tsx"],
      "@commerce/core/claim-messages": ["./stubs/claim-rules.ts"],
      "@/lib/returns-view": ["./stubs/never.tsx"],
      "@commerce/storage/keys": ["./stubs/storage-keys.ts"],
      "@commerce/ui/shadcn/checkbox": ["$nm/@commerce/ui/src/components/shadcn/checkbox.tsx"],
      "@/*": ["./sf/*"]
    }
  }
}
JSON
echo "ready: $dir"

import AppearanceRoutePage from '@spa/pages/account-area/appearance-route-page'
import { inAccount } from '@spa/shell/in-account'
import { createFileRoute } from '@tanstack/react-router'
import { cookies } from 'next/headers'
import Pending from '@/app/(admin)/account/loading'
import { PRODUCT_LAYOUT_COOKIE, parseProductLayout } from '@/lib/product-layout'

export const Route = createFileRoute('/_admin/account/appearance/')({
  loader: () => ({
    productLayout: parseProductLayout(cookies().get(PRODUCT_LAYOUT_COOKIE)?.value),
  }),
  head: () => ({ meta: [{ title: 'Appearance' }] }),
  pendingComponent: inAccount(Pending),
  component: inAccount(AppearanceRoutePage),
})

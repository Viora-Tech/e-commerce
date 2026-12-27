import { checkoutEditorQuery } from '@spa/lib/home-queries'
import CheckoutEditorPage from '@spa/pages/entry/checkout-editor-page'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/** Only the theme editor may be the way back (the page picker's Checkout): never another site. */
const THEME_EDITOR = /^\/online-store\/themes\/[0-9a-f-]{36}\/editor(\?[^#]*)?$/i

/**
 * Settings → Checkout → Customize: the full-screen checkout editor over the store's real
 * checkout. Signed-out members are sent to sign in by the `_editor` layout.
 */
export const Route = createFileRoute('/_editor/settings/checkout/editor/')({
  validateSearch: (s: Record<string, unknown>) => ({
    from: typeof s.from === 'string' && THEME_EDITOR.test(s.from) ? s.from : null,
  }),
  loader: async ({ context }) => {
    const data = await context.queryClient.ensureQueryData(checkoutEditorQuery())
    if (!data) throw redirect({ href: routes.settings.checkout() })
  },
  head: () => ({ meta: [{ title: 'Customize checkout' }] }),
  component: CheckoutEditorPage,
})

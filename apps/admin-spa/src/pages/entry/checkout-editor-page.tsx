import { checkoutEditorQuery } from '@spa/lib/home-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import CheckoutEditor from '@/components/settings/checkout-editor'

/** Settings › Checkout › Customize: the Next page's CheckoutEditor, unchanged. */
export default function CheckoutEditorPage() {
  // Hooks
  const { from } = useSearch({ from: '/_editor/settings/checkout/editor/' })
  const { data } = useSuspenseQuery(checkoutEditorQuery())

  // Early returns
  if (!data) return null

  // Render logic
  return <CheckoutEditor origin={data.origin} previewToken={data.previewToken} backHref={from} />
}

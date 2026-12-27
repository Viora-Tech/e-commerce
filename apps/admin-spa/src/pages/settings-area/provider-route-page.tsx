import { useParams } from '@tanstack/react-router'
import ProviderPage from '@/components/payments/provider-page'

/** Settings › Payments › one payment provider (Razorpay, Cashfree, Decentro UPI). */
export default function ProviderRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/settings/payments/providers/$id/' })

  // Render logic
  return <ProviderPage providerId={id} />
}

import type { Metadata } from 'next'
import AddProviderPage from '@/components/payments/add-provider-page'

export const metadata: Metadata = { title: 'Payment providers' }

/** Settings → Payments → Add payment provider: every provider, searchable and filterable. */
export default function Page() {
  return <AddProviderPage />
}

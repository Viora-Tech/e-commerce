import type { Metadata } from 'next'
import AdvancedPayments from '@/app/(admin)/settings/payments/advanced/advanced-payments'

export const metadata: Metadata = { title: 'Advanced payments' }

export default function Page() {
  return <AdvancedPayments />
}

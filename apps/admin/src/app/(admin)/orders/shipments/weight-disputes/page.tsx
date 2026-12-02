import type { Metadata } from 'next'
import WeightDisputesPage from '@/components/shipments/weight-disputes-page'
import { courierRechargesContent } from '@/data/courier-recharges'

export const metadata: Metadata = { title: courierRechargesContent.disputes.title }

export default function Page() {
  return <WeightDisputesPage />
}

import type { Metadata } from 'next'
import CreateClaimPage from '@/components/returns/create-claim-page'
import { createClaimContent } from '@/data/warranty-claims'

export const metadata: Metadata = { title: createClaimContent.title }

export default function Page() {
  return <CreateClaimPage />
}

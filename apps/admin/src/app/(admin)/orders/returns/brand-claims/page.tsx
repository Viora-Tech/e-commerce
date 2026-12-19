import type { Metadata } from 'next'
import BrandClaimsPage from '@/components/returns/brand-claims-page'
import { brandClaimContent } from '@/data/warranty-claims'

export const metadata: Metadata = { title: brandClaimContent.page.title }

export default function Page() {
  return <BrandClaimsPage />
}

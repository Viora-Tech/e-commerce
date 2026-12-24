import { createFileRoute } from '@tanstack/react-router'
import BrandClaimsPage from '@/components/returns/brand-claims-page'
import { brandClaimContent } from '@/data/warranty-claims'

export const Route = createFileRoute('/_admin/orders/returns/brand-claims')({
  head: () => ({ meta: [{ title: brandClaimContent.page.title }] }),
  component: BrandClaimsPage,
})

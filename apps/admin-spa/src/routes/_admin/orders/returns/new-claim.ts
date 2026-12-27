import NewClaimPage from '@spa/pages/orders-area/new-claim-page'
import { createFileRoute } from '@tanstack/react-router'
import { createClaimContent } from '@/data/warranty-claims'

export const Route = createFileRoute('/_admin/orders/returns/new-claim')({
  validateSearch: (s: Record<string, unknown>) => ({
    order: typeof s.order === 'string' ? s.order : undefined,
    variant: typeof s.variant === 'string' ? s.variant : undefined,
    serial: typeof s.serial === 'string' ? s.serial : undefined,
  }),
  head: () => ({ meta: [{ title: createClaimContent.title }] }),
  component: NewClaimPage,
})

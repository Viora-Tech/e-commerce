import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

export const Route = createFileRoute('/_admin/sales-channels/social/')({
  // Social media opens on Meta (Facebook, Instagram, WhatsApp).
  beforeLoad: () => {
    throw redirect({ href: routes.salesChannels.socialMeta() })
  },
})

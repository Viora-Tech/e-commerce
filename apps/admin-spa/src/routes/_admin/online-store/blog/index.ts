import { createFileRoute, redirect } from '@tanstack/react-router'

/** Blog posts moved under Content, as in Shopify; keep old links working. */
export const Route = createFileRoute('/_admin/online-store/blog/')({
  beforeLoad: () => {
    throw redirect({ href: '/content/blog-posts', replace: true })
  },
})

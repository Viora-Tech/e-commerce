import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_admin/online-store/')({
  beforeLoad: () => {
    throw redirect({ href: '/online-store/themes' })
  },
})

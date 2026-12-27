import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import { createElement } from 'react'
import Pending from '@/app/(admin)/settings/shipping/profiles/loading'
import ProfileForm from '@/components/shipping-zones/profile-form'

export const Route = createFileRoute('/_admin/settings/shipping/profiles/new/')({
  head: () => ({ meta: [{ title: 'Create shipping profile' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(() => createElement(ProfileForm, { profile: null })),
})

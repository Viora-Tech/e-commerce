import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/privacy/loading'
import CustomerPrivacySettings from '@/components/settings/customer-privacy-settings'

export const Route = createFileRoute('/_admin/settings/privacy/')({
  head: () => ({ meta: [{ title: 'Privacy & data requests' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(CustomerPrivacySettings),
})

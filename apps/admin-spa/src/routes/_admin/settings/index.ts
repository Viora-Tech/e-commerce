import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/loading'
import SettingsHome from '@/components/settings/settings-home'

/** The settings home: setup checklist and every settings page. */
export const Route = createFileRoute('/_admin/settings/')({
  head: () => ({ meta: [{ title: 'Settings' }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(SettingsHome),
})

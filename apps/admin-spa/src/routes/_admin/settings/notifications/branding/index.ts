import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/settings/notifications/loading'
import EmailBrandingPage from '@/components/notifications/branding/email-branding-page'
import { emailBrandingContent } from '@/data/email-branding'

export const Route = createFileRoute('/_admin/settings/notifications/branding/')({
  head: () => ({ meta: [{ title: emailBrandingContent.title }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(EmailBrandingPage),
})

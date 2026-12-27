import { invitationQuery } from '@spa/lib/home-queries'
import AcceptInvitationPage from '@spa/pages/entry/accept-invitation-page'
import { createFileRoute } from '@tanstack/react-router'

/** An emailed invitation link, signed in or not. */
export const Route = createFileRoute('/accept-invitation/$id/')({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(invitationQuery(params.id)),
  component: AcceptInvitationPage,
})

import { invitationQuery } from '@spa/lib/home-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import AcceptInvitationView from '@/components/invitations/accept-invitation-view'

/** An invitation link: the Next page's view, unchanged. */
export default function AcceptInvitationPage() {
  // Hooks
  const { id } = useParams({ from: '/accept-invitation/$id/' })
  const { data } = useSuspenseQuery(invitationQuery(id))

  // Render logic
  return (
    <AcceptInvitationView
      invitationId={id}
      preview={data.preview}
      signedInEmail={data.signedInEmail}
    />
  )
}

import AcceptInvitationView from '@/components/invitations/accept-invitation-view'
import { appRouter, call, serverContext } from '@/lib/api'
import { getSession } from '@/lib/auth'

type AcceptInvitationPageProps = { params: Promise<{ id: string }> }

export default async function AcceptInvitationPage({ params }: AcceptInvitationPageProps) {
  const { id } = await params
  const context = await serverContext()
  const [preview, session] = await Promise.all([
    call(appRouter.invitations.preview, { id }, { context }),
    getSession(),
  ])

  return (
    <AcceptInvitationView
      invitationId={id}
      preview={preview}
      signedInEmail={session?.user.email ?? null}
    />
  )
}

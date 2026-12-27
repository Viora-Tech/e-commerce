import AcceptInvitation from '@/components/invitations/accept-invitation'
import InvitationStateCard from '@/components/invitations/invitation-state-card'
import type { api } from '@/lib/api-client'

type AcceptInvitationViewProps = {
  invitationId: string
  preview: Awaited<ReturnType<typeof api.invitations.preview>>
  /** Who is signed in on this browser, if anyone. */
  signedInEmail: string | null
}

/**
 * The invitation link's page: accept (or sign in first) while it is pending, otherwise why it
 * no longer works. Shared by the Next page and the SPA route.
 */
export default function AcceptInvitationView({
  invitationId,
  preview,
  signedInEmail,
}: AcceptInvitationViewProps) {
  // Render logic
  return (
    <main className="flex min-h-svh items-start justify-center px-4 pt-[12vh]">
      {preview.state === 'pending' ? (
        <AcceptInvitation
          invitationId={invitationId}
          email={preview.email}
          storeName={preview.storeName}
          inviterName={preview.inviterName}
          roleName={preview.roleName}
          signedInEmail={signedInEmail}
        />
      ) : (
        <InvitationStateCard state={preview.state} />
      )}
    </main>
  )
}

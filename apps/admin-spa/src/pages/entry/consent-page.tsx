import { useLoaderData } from '@tanstack/react-router'
import ConsentForm from '@/components/mcp/consent-form'
import ConsentState from '@/components/mcp/consent-state'

/** "Allow Claude to use Waimers?", or why it cannot ask, from `oauthConsent.request`. */
export default function ConsentPage() {
  // Hooks
  const { answer, params, copy } = useLoaderData({ from: '/oauth/authorize' })

  // Early returns
  if (answer.state === 'ask')
    return (
      <ConsentForm
        params={params}
        client={answer.client}
        store={answer.store}
        email={answer.email}
        member={answer.member}
        initialScopes={answer.initialScopes}
      />
    )
  if (answer.state === 'no-store')
    return <ConsentState title={copy.consent.noStore} body={copy.consent.noStoreBody} />

  // Render logic
  return <ConsentState title={copy.consent.invalid} body={copy.consent.invalidBody} />
}

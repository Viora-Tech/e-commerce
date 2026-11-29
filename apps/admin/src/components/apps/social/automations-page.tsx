'use client'

import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeader from '@/components/layout/page-header'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import AutomationCard from './automation-card'
import type { SocialAutomation } from './social-types'

async function loadAutomations() {
  const [automations, accounts, collections] = await Promise.all([
    api.social.automations(),
    api.social.accounts(),
    api.collections.list().catch(() => []),
  ])
  return {
    automations,
    accounts,
    collections: collections.map((c) => ({ id: c.id, title: c.title })),
  }
}

/** Automations: post new products, and the weekly routine, each in its own card with its own Save. */
export default function SocialAutomationsPage() {
  // Hooks
  const { automations: copy } = useCopy(socialSetupContent)
  const { data, failed, retry, setData } = useLoad(loadAutomations, [])

  // Event handlers
  const handleSaved = (row: SocialAutomation) =>
    setData((d) =>
      d ? { ...d, automations: [...d.automations.filter((a) => a.id !== row.id), row] } : d,
    )

  // Render logic
  return (
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <PageHeader title={copy.title} summary={copy.subtitle} />
      {failed ? (
        <LoadFailedState size="page" heading={copy.loadFailed} failed={failed} onRetry={retry} />
      ) : data ? (
        (['new_product', 'routine'] as const).map((kind) => (
          <AutomationCard
            key={kind}
            kind={kind}
            saved={data.automations.find((a) => a.kind === kind)}
            accounts={data.accounts}
            collections={data.collections}
            onSaved={handleSaved}
          />
        ))
      ) : (
        <>
          <DataCardSkeleton fields={5} />
          <DataCardSkeleton fields={5} />
        </>
      )}
    </div>
  )
}

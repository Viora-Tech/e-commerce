'use client'

import { useState } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeader from '@/components/layout/page-header'
import PillTabs from '@/components/layout/pill-tabs'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { useRouter, useSearchParams } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import AutomationCard from './automation-card'
import type { AutomationKind } from './automation-form'
import type { SocialAutomation } from './social-types'

const KINDS: AutomationKind[] = ['new_product', 'routine']

const asKind = (value: string | null): AutomationKind =>
  KINDS.includes(value as AutomationKind) ? (value as AutomationKind) : 'new_product'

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

/**
 * Automations in segmented tabs (owner, 29 Nov 2026): New products | Weekly routine, the open
 * tab kept in `?tab=`; each tab saves from the sticky Save bar.
 */
export default function SocialAutomationsPage() {
  // Hooks
  const { automations: copy } = useCopy(socialSetupContent)
  const search = useSearchParams()
  const router = useRouter()
  const [tab, setTab] = useState<AutomationKind>(() => asKind(search.get('tab')))
  const { data, failed, retry, setData } = useLoad(loadAutomations, [])

  // Event handlers
  const handleTab = (next: AutomationKind) => {
    setTab(next)
    router.replace(`${routes.apps.page('social', 'automations')}?tab=${next}`, { scroll: false })
  }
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
        <>
          <PillTabs
            variant="segmented"
            label={copy.title}
            tabs={KINDS.map((k) => ({
              value: k,
              label: k === 'new_product' ? copy.newProduct.title : copy.routine.title,
            }))}
            value={tab}
            onChange={handleTab}
            className="self-start"
          />
          <AutomationCard
            key={tab}
            kind={tab}
            saved={data.automations.find((a) => a.kind === tab)}
            accounts={data.accounts}
            collections={data.collections}
            onSaved={handleSaved}
          />
        </>
      ) : (
        <DataCardSkeleton fields={5} />
      )}
    </div>
  )
}

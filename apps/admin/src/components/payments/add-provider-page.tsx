'use client'

import { ChevronRight, Filter } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Label } from '@commerce/ui/shadcn/label'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { useState } from 'react'
import SearchField from '@/components/fields/search-field'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import StatusChip from '@/components/layout/status-chip'
import LoadFailed from '@/components/states/load-failed'
import { addProviderContent } from '@/data/payment-providers'
import {
  gatewayCatalogue,
  type MethodId,
  methodNames,
  PAYMENTS_PAGE_HREF,
} from '@/data/payments-setup'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import GatewayLogo from './gateway-logo'
import MethodMark from './method-mark'
import type { PaymentsSetup } from './types'

/** The ways to pay the filter offers (cash on delivery is a manual method, not a provider's). */
const FILTERS: MethodId[] = ['upi', 'card', 'netbanking', 'wallet', 'emi']

/**
 * Settings → Payments → Add payment provider, copied from Shopify's "Third-party payment
 * providers": a filter field with a payment-method filter (checkbox list in a popover), then one
 * row per provider (name, fee line, its ways to pay, a chevron) opening the provider's page,
 * where it is connected.
 */
export default function AddProviderPage() {
  // Hooks
  const copy = useCopy(addProviderContent)
  const catalogue = useCopy(gatewayCatalogue)
  const names = useCopy(methodNames)
  const [setup, setSetup] = useState<PaymentsSetup | null>(null)
  const [query, setQuery] = useState('')
  const [methods, setMethods] = useState<MethodId[]>([])

  const { failed, retry } = useLoad(async () => {
    const s = await api.payments.setup()
    setSetup(s)
    return s
  })

  // Event handlers
  const handleToggle = (id: MethodId, on: boolean) =>
    setMethods((prev) => (on ? [...prev, id] : prev.filter((m) => m !== id)))

  const handleClear = () => setMethods([])

  // Early returns
  if (failed && !setup) return <LoadFailed failed={failed} onRetry={retry} />
  if (!setup) return <SectionPageSkeleton />

  // Render logic
  const q = query.trim().toLowerCase()
  const shipped = new Map(setup.gateways.map((g) => [g.id, g]))
  const results = catalogue.filter(
    (g) =>
      (!q ||
        g.name.toLowerCase().includes(q) ||
        g.methods.some((m) => names[m].name.toLowerCase().includes(q))) &&
      methods.every((m) => g.methods.includes(m)),
  )

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={copy.title} back={{ label: copy.back, href: PAYMENTS_PAGE_HREF }} />

      <div className="flex items-center gap-2">
        <SearchField
          aria-label={copy.search}
          placeholder={copy.search}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="flex-1"
        />
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant={methods.length ? 'secondary' : 'outline'}
                size="icon"
                aria-label={copy.filter}
              >
                <Filter aria-hidden="true" />
              </Button>
            }
          />
          <PopoverContent align="end" className="w-56 gap-1 p-2">
            <ul className="flex flex-col">
              {FILTERS.map((id) => (
                <li key={id}>
                  <Label className="flex items-center gap-2 rounded-sm px-2 py-1.5 font-normal hover:bg-muted">
                    <Checkbox
                      checked={methods.includes(id)}
                      onCheckedChange={(on) => handleToggle(id, on === true)}
                    />
                    <span className="text-body">{names[id].name}</span>
                  </Label>
                </li>
              ))}
            </ul>
            {methods.length ? (
              <Button variant="ghost" size="sm" className="self-start" onClick={handleClear}>
                {copy.clearFilter}
              </Button>
            ) : null}
          </PopoverContent>
        </Popover>
      </div>

      <DataCard className="h-auto p-0">
        {results.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-5 py-10 text-center">
            <p className="text-body font-medium text-ink-strong">{copy.noResults}</p>
            <p className="text-caption text-muted-foreground">{copy.noResultsHelp}</p>
          </div>
        ) : (
          <ul className="flex flex-col divide-y">
            {results.map((g) => {
              const app = shipped.get(g.id)
              return (
                <li key={g.id}>
                  <Link
                    href={routes.settings.paymentProvider(g.id)}
                    aria-label={copy.open(g.name)}
                    className="flex items-center gap-3 px-4 py-3 transition-colors first:rounded-t-lg last:rounded-b-lg hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <GatewayLogo id={g.id} monogram={g.monogram} />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-2 text-body font-medium text-ink-strong">
                        {g.name}
                        {app?.connected ? (
                          <StatusChip tone="success" dot={false}>
                            {copy.connected}
                          </StatusChip>
                        ) : !g.available || !app ? (
                          <StatusChip dot={false}>{copy.comingSoon}</StatusChip>
                        ) : null}
                      </span>
                      <span className="text-caption text-muted-foreground">
                        {copy.fees(g.fees)}
                      </span>
                      <span className="flex flex-wrap gap-1.5 pt-0.5">
                        {g.methods.map((m) => (
                          <MethodMark key={m} label={names[m].name} />
                        ))}
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </DataCard>
    </div>
  )
}

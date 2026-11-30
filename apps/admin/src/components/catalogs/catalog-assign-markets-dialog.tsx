'use client'

import type { MarketView } from '@commerce/core'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { useState } from 'react'
import SearchField from '@/components/fields/search-field'
import FormDialog from '@/components/layout/form-dialog'
import PillTabs from '@/components/layout/pill-tabs'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'

type CatalogAssignMarketsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  markets: MarketView[]
  marketIds: string[]
  /** "Uses Gulf range now" beside a market another catalog has. */
  noteOf: (market: MarketView) => string | null
  onDone: (marketIds: string[]) => void
}

type Tab = 'regions' | 'b2b' | 'channels'

/**
 * Shopify's Assign markets: search, the Regions / B2B / Channels tabs and a tick per market.
 * Markets here are regions only, so B2B and Channels say what Shopify says when a store has
 * no market of that type.
 */
export default function CatalogAssignMarketsDialog({
  open,
  onOpenChange,
  markets,
  marketIds,
  noteOf,
  onDone,
}: CatalogAssignMarketsDialogProps) {
  // Hooks
  const { assign: copy } = useCopy(catalogsContent)
  const [picked, setPicked] = useState(marketIds)
  const [tab, setTab] = useState<Tab>('regions')
  const [query, setQuery] = useState('')

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setPicked(marketIds)
      setQuery('')
      setTab('regions')
    }
    onOpenChange(next)
  }

  const handleDone = () => {
    onDone(picked)
    onOpenChange(false)
  }

  // Render logic
  const term = query.trim().toLowerCase()
  const shown = markets.filter((m) => !term || m.name.toLowerCase().includes(term))

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={copy.title}
      submitLabel={copy.done}
      dirty={JSON.stringify(picked) !== JSON.stringify(marketIds)}
      onSubmit={handleDone}
    >
      <div className="flex flex-col gap-3">
        <SearchField
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={copy.search}
          aria-label={copy.search}
          autoComplete="off"
        />
        <PillTabs
          variant="segmented"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'regions' as Tab, label: copy.regions },
            { value: 'b2b' as Tab, label: copy.b2b },
            { value: 'channels' as Tab, label: copy.channels },
          ]}
        />
        <div className="flex min-h-48 flex-col gap-1">
          {tab !== 'regions' ? (
            <p className="m-auto text-center text-body text-muted-foreground">{copy.noneOfType}</p>
          ) : shown.length === 0 ? (
            <p className="m-auto text-center text-body text-muted-foreground">{copy.noMatch}</p>
          ) : (
            shown.map((m) => {
              const note = noteOf(m)
              return (
                <label
                  key={m.id}
                  htmlFor={`assign-market-${m.id}`}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 hover:bg-muted/50"
                >
                  <Checkbox
                    id={`assign-market-${m.id}`}
                    checked={picked.includes(m.id)}
                    onCheckedChange={(on) =>
                      setPicked((p) => (on === true ? [...p, m.id] : p.filter((id) => id !== m.id)))
                    }
                  />
                  <span className="text-body text-ink-strong">{m.name}</span>
                  <span className="text-caption text-muted-foreground">{m.currency}</span>
                  {note ? (
                    <span className="ml-auto text-caption text-muted-foreground">{note}</span>
                  ) : null}
                </label>
              )
            })
          )}
        </div>
      </div>
    </FormDialog>
  )
}

'use client'

import { Search } from '@commerce/ui/icons'
import { Input } from '@commerce/ui/shadcn/input'
import { Tabs, TabsList, TabsTrigger } from '@commerce/ui/shadcn/tabs'
import { useState } from 'react'
import { cartUpsellAnalyticsContent } from '@/data/cart-upsell-analytics'
import { useCopy } from '@/hooks/use-copy'

export type AnalyticsCart = { id: string; name: string; role: 'a' | 'b' | null; live: boolean }

/** What the page reports on: every cart, one cart, or the running test (live cart vs test cart). */
export type AnalyticsPick =
  | { kind: 'all' }
  | { kind: 'cart'; id: string; name: string }
  | { kind: 'test'; a: AnalyticsCart; b: AnalyticsCart }

type AnalyticsPickerProps = {
  carts: AnalyticsCart[]
  pick: AnalyticsPick
  onPick: (pick: AnalyticsPick) => void
}

const ROW = 'w-full truncate rounded-md px-2 py-1.5 text-left text-body'

/**
 * Upcart's analytics picker: Cart and Test tabs; under Cart a search and All carts, Live carts
 * and Draft carts; under Test the running test and Past tests.
 */
export default function AnalyticsPicker({ carts, pick, onPick }: AnalyticsPickerProps) {
  // Hooks
  const { picker: copy } = useCopy(cartUpsellAnalyticsContent)
  const [tab, setTab] = useState<'cart' | 'test'>(pick.kind === 'test' ? 'test' : 'cart')
  const [query, setQuery] = useState('')

  // Helpers
  const active = (on: boolean) => `${ROW} ${on ? 'bg-muted font-medium' : 'hover:bg-muted/60'}`
  const group = (title: string, rows: AnalyticsCart[]) => (
    <div className="flex flex-col gap-0.5">
      <p className="px-2 pt-2 text-caption text-muted-foreground">{title}</p>
      {rows.length ? (
        rows.map((c) => (
          <button
            key={c.id}
            type="button"
            className={active(pick.kind === 'cart' && pick.id === c.id)}
            onClick={() => onPick({ kind: 'cart', id: c.id, name: c.name })}
          >
            {c.name}
          </button>
        ))
      ) : (
        <p className="px-2 py-1.5 text-body text-muted-foreground">{copy.none}</p>
      )}
    </div>
  )

  // Event handlers
  const handleTab = (v: unknown) => {
    if (v === 'cart' || v === 'test') setTab(v)
  }

  // Render logic
  const q = query.trim().toLowerCase()
  const shown = carts.filter((c) => !q || c.name.toLowerCase().includes(q))
  const a = carts.find((c) => c.role === 'a' && c.live)
  const b = carts.find((c) => c.role === 'b' && c.live)
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-card p-3">
      <Tabs value={tab} onValueChange={handleTab}>
        <TabsList className="w-full">
          <TabsTrigger value="cart" className="flex-1">
            {copy.cart}
          </TabsTrigger>
          <TabsTrigger value="test" className="flex-1">
            {copy.test}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'cart' ? (
        <>
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label={copy.search}
              placeholder={copy.search}
              value={query}
              className="pl-8"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-0.5">
            <p className="px-2 text-caption text-muted-foreground">{copy.overall}</p>
            <button
              type="button"
              className={active(pick.kind === 'all')}
              onClick={() => onPick({ kind: 'all' })}
            >
              {copy.allCarts}
            </button>
          </div>
          {group(
            copy.live,
            shown.filter((c) => c.live),
          )}
          {group(
            copy.drafts,
            shown.filter((c) => !c.live),
          )}
        </>
      ) : (
        <div className="flex flex-col gap-0.5">
          <p className="px-2 text-caption text-muted-foreground">{copy.liveTests}</p>
          {a && b ? (
            <button
              type="button"
              className={active(pick.kind === 'test')}
              onClick={() => onPick({ kind: 'test', a, b })}
            >
              {copy.vs(a.name, b.name)}
            </button>
          ) : (
            <p className="px-2 py-1.5 text-body text-muted-foreground">{copy.noTests}</p>
          )}
          <p className="px-2 pt-2 text-caption text-muted-foreground">{copy.pastTests}</p>
          <p className="px-2 py-1.5 text-caption text-muted-foreground">{copy.noPast}</p>
        </div>
      )}
    </div>
  )
}

'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { useEffect, useRef, useState } from 'react'
import KitThumb from '@/components/kit/kit-thumb'
import DataCard from '@/components/layout/data-card'
import RecordCombobox from '@/components/pickers/record-combobox'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { formatPaise } from '@/lib/money'
import TryProductResult, { type EmiTryResult } from './try-product-result'

type Hit = Awaited<ReturnType<typeof api.products.searchVariants>>[number]

/** Matching products the search lists (each with all its variants). */
const LIMIT = 8

/** "Mouse / White", or the product alone for a product with one variant. */
function labelOf(hit: { title: string; variantTitle: string }): string {
  return hit.variantTitle && hit.variantTitle !== 'Default'
    ? `${hit.title} / ${hit.variantTitle}`
    : hit.title
}

/**
 * Try a product (EMI & offers Overview, 10 Dec 2026): pick a real product (or one of its
 * variants) and see what its product page shows with the saved settings, or why it shows no
 * EMI. The answer comes from the API (`emi.tryVariant`), which runs the storefront's own rules.
 * Each answer is kept only while its product is still the picked one, so a slow answer for an
 * earlier pick never replaces the newer one.
 */
export default function TryProductCard() {
  // Hooks
  const copy = useCopy(emiContent)
  const [search, setSearch] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [searching, setSearching] = useState(false)
  const [picked, setPicked] = useState<Hit | null>(null)
  const [result, setResult] = useState<EmiTryResult | null>(null)
  const [failed, setFailed] = useState(false)
  /** The variant whose answer is wanted now; answers for any other variant are dropped. */
  const wanted = useRef<string | null>(null)

  useEffect(() => {
    if (search.trim() === '') {
      setHits([])
      setSearching(false)
      return
    }
    let cancelled = false
    setSearching(true)
    const timer = setTimeout(() => {
      api.products
        .searchVariants({ search, limit: LIMIT })
        .then((rows) => !cancelled && setHits(rows))
        .catch(() => !cancelled && setHits([]))
        .finally(() => !cancelled && setSearching(false))
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [search])

  // Event handlers
  const handlePick = (hit: Hit) => {
    setPicked(hit)
    setResult(null)
    setFailed(false)
    setSearch('')
    setHits([])
    wanted.current = hit.variantId
    api.emi.tryVariant({ variantId: hit.variantId }).then(
      (answer) => wanted.current === hit.variantId && setResult(answer),
      () => wanted.current === hit.variantId && setFailed(true),
    )
  }

  const handleReset = () => {
    wanted.current = null
    setPicked(null)
    setResult(null)
    setFailed(false)
  }

  // Render logic
  const t = copy.tryProduct
  const status = searching ? t.searching : search.trim() && hits.length === 0 ? t.noMatch : null
  const checking = picked !== null && result === null && !failed

  return (
    // `overflow-visible`: the search's matches float below the card, over "Where EMI starts".
    <DataCard
      title={t.title}
      subtitle={t.help}
      className="overflow-visible"
      bodyClassName="flex flex-col gap-4"
    >
      {picked ? (
        <div className="flex items-center gap-3">
          <KitThumb src={picked.imageUrl} alt="" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body text-ink-strong">{labelOf(picked)}</span>
            {picked.pricePaise !== null ? (
              <span className="text-caption text-muted-foreground tabular-nums">
                {t.price(formatPaise(picked.pricePaise))}
              </span>
            ) : null}
          </span>
          <Button variant="outline" size="sm" onClick={handleReset}>
            {t.change}
          </Button>
        </div>
      ) : (
        <RecordCombobox
          list="popover"
          placeholder={t.search}
          query={search}
          onQueryChange={setSearch}
          items={hits}
          itemKey={(h) => h.variantId}
          onPick={handlePick}
          status={status}
          renderItem={(h) => (
            <>
              <KitThumb src={h.imageUrl} alt="" />
              <span className="min-w-0 flex-1 truncate text-body">{labelOf(h)}</span>
              {h.pricePaise !== null ? (
                <span className="text-caption text-muted-foreground tabular-nums">
                  {formatPaise(h.pricePaise)}
                </span>
              ) : null}
            </>
          )}
        />
      )}
      {checking ? (
        <p role="status" className="flex items-center gap-2 text-caption text-muted-foreground">
          <Spinner className="size-3.5" />
          {t.checking}
        </p>
      ) : null}
      {failed ? <p className="text-caption text-destructive">{t.failed}</p> : null}
      {picked && result ? <TryProductResult result={result} /> : null}
    </DataCard>
  )
}

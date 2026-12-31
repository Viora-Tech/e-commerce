'use client'

import { Save } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import StatusChip from '@/components/layout/status-chip'
import LoadFailed from '@/components/states/load-failed'
import { productCollectionsCardContent, productCollectionsContent } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'
import type { LoadFailure } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { isForbidden } from '@/lib/forbidden'
import { collectionIdsToSave } from './collection-pick'
import ProductCollectionsField, { type CollectionOption } from './product-collections-field'

type ProductCollectionsCardProps = {
  /** Null while the product is unsaved. */
  productId: string | null
  /**
   * A new product's picks, held until it is created and then saved with it: Shopify lets you
   * choose collections before the first save (audit #200).
   */
  onPendingChange?: ((collectionIds: string[]) => void) | undefined
  /** Changes after each product save; smart collections re-evaluate on save, so refetch. */
  revision?: number
}

type Loaded = { manual: CollectionOption[]; automatic: CollectionOption[]; memberOf: string[] }

/**
 * Manual collections this product sits in (editable here) plus the automatic
 * ones it currently matches (read-only: they follow the collection's rules).
 * Saves on its own button, like MetafieldsCard, so the page's save bar and
 * its product write stay untouched.
 */
export default function ProductCollectionsCard({
  productId,
  revision = 0,
  onPendingChange,
}: ProductCollectionsCardProps) {
  // Hooks
  const copy = useCopy(productCollectionsCardContent)
  const fieldCopy = useCopy(productCollectionsContent)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [value, setValue] = useState<string[]>([])
  const [saved, setSaved] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  /* A failed read shows Try again instead of an empty picker, so a save cannot drop the
     collections the product is already in. `attempt` reads again. */
  const [failed, setFailed] = useState<LoadFailure | false>(false)
  const [attempt, setAttempt] = useState(0)

  // A new product: the manual collections to pick from, nothing chosen yet.
  useEffect(() => {
    if (productId || attempt < 0) return
    let live = true
    setFailed(false)
    api.collections
      .list()
      .then((all) => {
        if (!live) return
        setLoaded({ manual: all.filter((c) => c.kind === 'manual'), automatic: [], memberOf: [] })
      })
      .catch((error: unknown) => live && setFailed(isForbidden(error) ? 'no-access' : 'error'))
    return () => {
      live = false
    }
  }, [productId, attempt])

  useEffect(() => {
    if (!productId || revision < 0 || attempt < 0) return
    let live = true
    setFailed(false)
    Promise.all([api.collections.list(), api.collections.forProduct({ productId })])
      .then(([all, memberOf]) => {
        if (!live) return
        const manual = all.filter((c) => c.kind === 'manual').map((c) => ({ ...c }))
        const automatic = all.filter((c) => c.kind === 'automatic' && memberOf.includes(c.id))
        setLoaded({ manual, automatic, memberOf })
        const manualIds = memberOf.filter((id) => manual.some((c) => c.id === id))
        setValue(manualIds)
        setSaved(manualIds)
      })
      .catch((error: unknown) => live && setFailed(isForbidden(error) ? 'no-access' : 'error'))
    return () => {
      live = false
    }
  }, [productId, revision, attempt])

  // Event handlers
  const handleSave = async () => {
    if (!productId || !loaded) return
    setBusy(true)
    try {
      const collectionIds = collectionIdsToSave(value, loaded.manual)
      await api.collections.setForProduct({ productId, collectionIds })
      setValue(collectionIds)
      setSaved(collectionIds)
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handlePick = (next: string[]) => {
    setValue(next)
    if (!productId) onPendingChange?.(next)
  }

  /** A collection made in the picker (#982): offered from now on and picked for this product. */
  const handleCreated = (collection: CollectionOption) => {
    if (!loaded) return
    setLoaded({ ...loaded, manual: [...loaded.manual, collection] })
    handlePick([...value, collection.id])
    toast.success(
      productId
        ? fieldCopy.create.created(collection.title)
        : fieldCopy.create.createdNew(collection.title),
    )
  }

  // Render logic
  const dirty = JSON.stringify(value) !== JSON.stringify(saved)

  return (
    <DataCard
      title={copy.heading}
      action={
        productId && dirty ? (
          <Button loading={busy} size="sm" onClick={() => void handleSave()} disabled={busy}>
            <Save aria-hidden="true" />
            {copy.save}
          </Button>
        ) : null
      }
      bodyClassName="flex flex-col gap-4"
    >
      {failed && loaded === null ? (
        <LoadFailed failed={failed} onRetry={() => setAttempt((n) => n + 1)} size="inline" />
      ) : loaded === null ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <>
          <ProductCollectionsField
            options={loaded.manual}
            value={value}
            onChange={handlePick}
            onCreated={handleCreated}
          />
          <div className="flex flex-col gap-1.5">
            <FieldLabel>{copy.automaticLabel}</FieldLabel>
            {loaded.automatic.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {loaded.automatic.map((c) => (
                  <li key={c.id} className="max-w-full">
                    <StatusChip dot={false} className="max-w-full">
                      <span className="min-w-0 truncate">{c.title}</span>
                    </StatusChip>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body text-muted-foreground">{copy.automaticNone}</p>
            )}
            <FieldDescription>{copy.automaticHelp}</FieldDescription>
          </div>
        </>
      )}
    </DataCard>
  )
}

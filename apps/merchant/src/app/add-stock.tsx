import { Barcode, Lock, SearchX } from 'lucide-react-native'
import { useState } from 'react'
import { Alert, Text } from 'react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import StockAddSheet, { type StockAsk } from '@/components/stock-add-sheet'
import StockCodeEntry from '@/components/stock-code-entry'
import StockFoundCard from '@/components/stock-found-card'
import StockMatchList from '@/components/stock-match-list'
import TrayCard from '@/components/tray-card'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useAddStock, useCodeLookup } from '@/hooks/use-add-stock'
import { useMember } from '@/hooks/use-member'
import { useCanEditStock, useProductStats, useStockLocation } from '@/hooks/use-products'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import type { StockReason } from '@/lib/product-edit'
import { itemName } from '@/lib/product-words'

/** The server's own default, until the store's answer is in. */
const LOW_DEFAULT = 5

type Added = { title: string; body: string }

/**
 * Add stock (Figma V2 "Stock"): a barcode or SKU finds the exact variant, then how many came in.
 * The code is typed for now. A camera reader can take StockCodeEntry's place: it has the same one
 * job, calling `onCode` with what it read (docs/handoff/changes/2026-12-19-merchant-app-products.md).
 */
export default function AddStockScreen() {
  // Hooks
  const words = useCopy(productsCopy, productsHi)
  const member = useMember()
  const allowed = useCanEditStock()
  const location = useStockLocation(allowed)
  const stats = useProductStats()
  const [code, setCode] = useState('')
  const [pickedId, setPickedId] = useState<string | null>(null)
  const lookup = useCodeLookup(code)
  const stock = useAddStock()
  const [ask, setAsk] = useState<StockAsk | null>(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unsure, setUnsure] = useState(false)
  const [added, setAdded] = useState<Added | null>(null)
  // Grows with every stock added, so the field comes back empty and open for the next code.
  const [round, setRound] = useState(0)

  // Event handlers
  const handleCode = (next: string) => {
    setPickedId(null)
    setAdded(null)
    setUnsure(false)
    if (next === code) lookup.refetch()
    else setCode(next)
  }

  const handleAdd = (units: number) => {
    if (!found) return
    const name = itemName(found.productTitle, found.variantTitle)
    setAsk({ variantId: found.variantId, name, units, from: found.onHand })
    setError(null)
    setUnsure(false)
    setAsking(true)
  }

  const handleConfirm = async (reason: StockReason) => {
    const at = location.data
    if (!ask || !at) return
    setError(null)
    const { variantId, units, name } = ask
    const result = await stock.add({ variantId, locationId: at.id, delta: units, reason })
    if (!result) return
    if (result.kind === 'refused') {
      setError(result.message ?? words.noAnswer)
      return
    }
    setAsking(false)
    if (result.kind === 'unsure') {
      setUnsure(true)
      return
    }
    if (result.kind === 'queued') {
      Alert.alert(name, words.sentForApproval)
      return
    }
    setAdded({
      title: fill(copy.done, { n: count(units), name }),
      body: fill(copy.doneBody, { location: at.name, total: count(result.total) }),
    })
    setCode('')
    setPickedId(null)
    setRound((r) => r + 1)
  }

  // Render logic
  const copy = words.addPage
  const matches = code ? (lookup.data ?? []) : []
  const found = matches.length === 1 ? matches[0] : matches.find((m) => m.variantId === pickedId)
  const header = <PageHeader back eyebrow={copy.eyebrow} title={copy.title} />
  const ready = allowed && !!location.data

  return (
    <Screen header={header} withTabBar={false}>
      {member.isPending || (allowed && location.isPending) ? <SkeletonRows rows={2} /> : null}
      {member.isError || location.isError ? (
        <ErrorCard
          message={errorMessage(member.error ?? location.error)}
          onRetry={() => (member.isError ? member.refetch() : location.refetch())}
        />
      ) : null}
      {member.isSuccess && !allowed ? (
        <EmptyCard icon={Lock} title={copy.noAccess} body={copy.noAccessBody} />
      ) : null}
      {location.isSuccess && !location.data ? (
        <EmptyCard icon={Lock} title={copy.noLocation} />
      ) : null}
      {ready ? (
        <>
          <StockCodeEntry key={round} busy={lookup.isFetching && !stock.busy} onCode={handleCode} />
          {unsure ? (
            <TrayCard>
              <Text accessibilityRole="alert" className="font-body-medium text-body text-bad">
                {copy.unsure}
              </Text>
            </TrayCard>
          ) : null}
          {added ? (
            <StaggerItem index={0}>
              <TrayCard edge={copy.doneEdge} gapClass="gap-1">
                <Text
                  accessibilityLiveRegion="polite"
                  className="pt-1 font-body-semibold text-lead text-ink"
                >
                  {added.title}
                </Text>
                <Text className="font-body text-body text-muted">{added.body}</Text>
              </TrayCard>
            </StaggerItem>
          ) : null}
          {!code && !added ? (
            <EmptyCard icon={Barcode} title={copy.hintTitle} body={copy.hintBody} />
          ) : null}
          {code && lookup.isPending ? <SkeletonRows rows={1} /> : null}
          {code && lookup.isError ? (
            <ErrorCard message={errorMessage(lookup.error)} onRetry={() => lookup.refetch()} />
          ) : null}
          {code && lookup.isSuccess && matches.length === 0 ? (
            <EmptyCard icon={SearchX} title={copy.noneTitle} body={fill(copy.noneBody, { code })} />
          ) : null}
          {matches.length > 1 && !found ? (
            <StockMatchList matches={matches} onPick={setPickedId} />
          ) : null}
          {found ? (
            <StaggerItem key={found.variantId} index={0}>
              <StockFoundCard
                match={found}
                lowThreshold={stats.data?.lowStockThreshold ?? LOW_DEFAULT}
                onAdd={handleAdd}
              />
            </StaggerItem>
          ) : null}
        </>
      ) : null}
      <StockAddSheet
        ask={ask}
        open={asking}
        busy={stock.busy}
        error={error}
        locationName={location.data?.name ?? ''}
        onConfirm={handleConfirm}
        onClose={() => setAsking(false)}
      />
    </Screen>
  )
}

import { SearchX } from 'lucide-react-native'
import { Text } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import type { StockFlow } from '@/hooks/use-stock-flow'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import EmptyCard from './empty-card'
import ErrorCard from './error-card'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'
import StockAddSheet from './stock-add-sheet'
import StockFoundCard from './stock-found-card'
import StockMatchList from './stock-match-list'
import TrayCard from './tray-card'

type StockResultsProps = { flow: StockFlow }

/** What a typed or scanned code came to: the product, several, none, or the stock just added. */
export default function StockResults({ flow }: StockResultsProps) {
  // Hooks
  const { addPage: copy } = useCopy(productsCopy, productsHi)

  // Render logic
  const { code, lookup, matches, found, added, unsure } = flow

  return (
    <>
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
      {code && lookup.isPending ? <SkeletonRows rows={1} /> : null}
      {code && lookup.isError ? (
        <ErrorCard message={errorMessage(lookup.error)} onRetry={() => lookup.refetch()} />
      ) : null}
      {code && lookup.isSuccess && matches.length === 0 ? (
        <EmptyCard icon={SearchX} title={copy.noneTitle} body={fill(copy.noneBody, { code })} />
      ) : null}
      {matches.length > 1 && !found ? (
        <StockMatchList matches={matches} onPick={flow.pick} />
      ) : null}
      {found ? (
        <StaggerItem key={found.variantId} index={0}>
          <StockFoundCard match={found} lowThreshold={flow.lowThreshold} onAdd={flow.askToAdd} />
        </StaggerItem>
      ) : null}
      <StockAddSheet {...flow.sheet} />
    </>
  )
}

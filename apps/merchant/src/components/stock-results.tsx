import { Text } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { productsHi } from '@/data/hi/products'
import { newCodeCopy } from '@/data/new-code'
import { productsCopy } from '@/data/products'
import type { StockFlow } from '@/hooks/use-stock-flow'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import ErrorCard from './error-card'
import SerialUnitList from './serial-unit-list'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'
import StockAddSheet from './stock-add-sheet'
import StockFoundCard from './stock-found-card'
import StockMatchList from './stock-match-list'
import TrayCard from './tray-card'

type StockResultsProps = { flow: StockFlow }

/**
 * What a typed or scanned code came to: the product, several to choose from, or the stock just
 * added. A code nobody has goes on in new-code-steps.tsx, a single piece opens its own page.
 */
export default function StockResults({ flow }: StockResultsProps) {
  // Hooks
  const { addPage: copy } = useCopy(productsCopy, productsHi)
  const { orPiece } = useCopy(newCodeCopy, newCodeHi)

  // Render logic
  const { matches, units, found, added, unsure } = flow
  const choosing = flow.outcome === 'choose' || matches.length > 1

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
      {flow.pending ? <SkeletonRows rows={1} /> : null}
      {flow.failure ? (
        <ErrorCard message={errorMessage(flow.failure)} onRetry={flow.retry} />
      ) : null}
      {choosing && !found && !flow.pending ? (
        <>
          {matches.length > 0 ? <StockMatchList matches={matches} onPick={flow.pick} /> : null}
          {units.length > 0 ? (
            <SerialUnitList units={units} edge={matches.length > 0 ? orPiece : copy.several} />
          ) : null}
        </>
      ) : null}
      {found && !flow.pending ? (
        <StaggerItem key={found.variantId} index={0}>
          <StockFoundCard
            match={found}
            lowThreshold={flow.lowThreshold}
            onAdd={flow.canAdd ? flow.askToAdd : undefined}
          />
        </StaggerItem>
      ) : null}
      <StockAddSheet {...flow.sheet} />
    </>
  )
}

import { Barcode } from 'lucide-react-native'
import EmptyCard from '@/components/empty-card'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import StockAccess from '@/components/stock-access'
import StockCodeEntry from '@/components/stock-code-entry'
import StockResults from '@/components/stock-results'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useStockFlow } from '@/hooks/use-stock-flow'
import { useCopy } from '@/lib/copy'

/**
 * Add stock (Figma V2 "Stock"): a typed barcode or SKU finds the exact variant, then how many came
 * in. "Scan with the camera" opens the scanner (scan.tsx), which does the same from there.
 */
export default function AddStockScreen() {
  // Hooks
  const { addPage: copy } = useCopy(productsCopy, productsHi)
  const flow = useStockFlow()

  return (
    <Screen
      header={<PageHeader back eyebrow={copy.eyebrow} title={copy.title} />}
      withTabBar={false}
    >
      <StockAccess flow={flow} />
      {flow.ready ? (
        <>
          <StockCodeEntry key={flow.round} busy={flow.finding} onCode={flow.find} />
          {!flow.code && !flow.added ? (
            <EmptyCard icon={Barcode} title={copy.hintTitle} body={copy.hintBody} />
          ) : null}
          <StockResults flow={flow} />
        </>
      ) : null}
    </Screen>
  )
}

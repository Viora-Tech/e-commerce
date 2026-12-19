import type { BarcodeType } from 'expo-camera'
import { useRouter } from 'expo-router'
import { SearchX } from 'lucide-react-native'
import { useState } from 'react'
import { View } from 'react-native'
import EmptyCard from '@/components/empty-card'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import ScanAsk from '@/components/scan-ask'
import ScanPanel from '@/components/scan-panel'
import ScanStage from '@/components/scan-stage'
import Screen from '@/components/screen'
import StockAccess from '@/components/stock-access'
import StockResults from '@/components/stock-results'
import { scanHi } from '@/data/hi/scan'
import { scanCopy } from '@/data/scan'
import { useScanner } from '@/hooks/use-scanner'
import { useStockFlow } from '@/hooks/use-stock-flow'
import { useCopy } from '@/lib/copy'

/** Retail barcodes and QR codes; fewer kinds means fewer wrong reads. */
const CODES: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr']

/**
 * Scan (Figma V2 "Stock · scan"): the camera reads a label, then the same steps as a typed code.
 * Reading a code only looks it up; stock changes after "Add n to stock" and its confirm sheet.
 */
export default function ScanScreen() {
  // Hooks
  const copy = useCopy(scanCopy, scanHi)
  const router = useRouter()
  const flow = useStockFlow()
  const [notProduct, setNotProduct] = useState(false)
  const scanner = useScanner((code) => {
    if (code) flow.find(code)
    else setNotProduct(true)
  })

  // Event handlers
  const handleClose = () => {
    if (router.canGoBack()) router.back()
    else router.replace('/add-stock')
  }

  const handleNext = () => {
    setNotProduct(false)
    flow.clear()
    scanner.next()
  }

  const handleAgain = () => {
    setNotProduct(false)
    flow.clear()
    scanner.again()
  }

  // Early returns
  const header = <PageHeader back eyebrow={copy.eyebrow} title={copy.title} />
  if (!flow.ready) {
    return (
      <Screen header={header} withTabBar={false}>
        <StockAccess flow={flow} />
      </Screen>
    )
  }
  if (!scanner.permission?.granted || scanner.broken) {
    return (
      <Screen header={header} withTabBar={false}>
        <ScanAsk scanner={scanner} onType={handleClose} />
      </Screen>
    )
  }

  // Render logic
  const open = notProduct || flow.code !== '' || !!flow.added
  const unread =
    notProduct || flow.lookup.isError || (flow.lookup.isSuccess && flow.matches.length === 0)

  return (
    <ScanStage
      scanner={scanner}
      codes={CODES}
      eyebrow={copy.eyebrow}
      title={copy.title}
      hint={open ? null : copy.hint}
      onClose={handleClose}
    >
      {open ? (
        <ScanPanel>
          {notProduct ? (
            <EmptyCard icon={SearchX} title={copy.notProductTitle} body={copy.notProductBody} />
          ) : (
            <StockResults flow={flow} />
          )}
          {unread && !flow.added ? (
            <View className="gap-2">
              <PillButton label={copy.again} tone="strong" onPress={handleAgain} />
              <PillButton label={copy.type} tone="light" onPress={handleClose} />
            </View>
          ) : (
            <PillButton
              label={flow.added ? copy.next : copy.another}
              tone={flow.added ? 'strong' : 'light'}
              onPress={handleNext}
            />
          )}
        </ScanPanel>
      ) : null}
    </ScanStage>
  )
}

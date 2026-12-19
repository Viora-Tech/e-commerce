import { type BarcodeSettings, CameraView } from 'expo-camera'
import { useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SearchX, X, Zap } from 'lucide-react-native'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import EmptyCard from '@/components/empty-card'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import ScanAsk from '@/components/scan-ask'
import ScanButton from '@/components/scan-button'
import ScanFrame from '@/components/scan-frame'
import ScanPanel from '@/components/scan-panel'
import Screen from '@/components/screen'
import StockAccess from '@/components/stock-access'
import StockResults from '@/components/stock-results'
import { scanHi } from '@/data/hi/scan'
import { scanCopy } from '@/data/scan'
import { useScanner } from '@/hooks/use-scanner'
import { useStockFlow } from '@/hooks/use-stock-flow'
import { useCopy } from '@/lib/copy'

/** Retail barcodes and QR codes; fewer kinds means fewer wrong reads. */
const CODES: BarcodeSettings = {
  barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'],
}

/**
 * Scan (Figma V2 "Stock · scan"): the camera reads a label, then the same steps as a typed code.
 * Reading a code only looks it up; stock changes after "Add n to stock" and its confirm sheet.
 */
export default function ScanScreen() {
  // Hooks
  const copy = useCopy(scanCopy, scanHi)
  const router = useRouter()
  const insets = useSafeAreaInsets()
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
    <View className="flex-1 bg-night">
      <StatusBar style="light" />
      {scanner.running ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={scanner.torch}
          barcodeScannerSettings={CODES}
          onBarcodeScanned={scanner.handleScanned}
          onMountError={scanner.handleBroken}
        />
      ) : null}
      {open ? null : (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center gap-5">
          <ScanFrame />
          <View className="rounded-full bg-scrim px-3.5 py-2">
            <Text className="font-body-medium text-note text-on-night">{copy.hint}</Text>
          </View>
        </View>
      )}
      <View
        style={{ paddingTop: insets.top }}
        className="absolute inset-x-0 top-0 flex-row items-center bg-scrim"
      >
        <View className="flex-1 flex-row items-center gap-2.5 px-4 pb-3.5 pt-2">
          <ScanButton icon={X} label={copy.close} onPress={handleClose} />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              numberOfLines={1}
              className="font-body-medium text-eyebrow uppercase tracking-eyebrow text-on-night"
            >
              {copy.eyebrow}
            </Text>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              className="font-body-semibold text-page tracking-name text-on-night"
            >
              {copy.title}
            </Text>
          </View>
          <ScanButton
            icon={Zap}
            label={copy.torch}
            on={scanner.torch}
            onPress={scanner.toggleTorch}
          />
        </View>
      </View>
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
    </View>
  )
}

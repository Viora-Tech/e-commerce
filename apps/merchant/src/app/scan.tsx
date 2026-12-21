import { useLocalSearchParams, useRouter } from 'expo-router'
import { SearchX } from 'lucide-react-native'
import { View } from 'react-native'
import EmptyCard from '@/components/empty-card'
import NewCodeSteps from '@/components/new-code-steps'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import ScanAsk from '@/components/scan-ask'
import ScanPanel from '@/components/scan-panel'
import ScanStage from '@/components/scan-stage'
import Screen from '@/components/screen'
import StockAccess from '@/components/stock-access'
import StockResults from '@/components/stock-results'
import { newCodeHi } from '@/data/hi/new-code'
import { scanHi } from '@/data/hi/scan'
import { serialsHi } from '@/data/hi/serials'
import { newCodeCopy } from '@/data/new-code'
import { scanCopy } from '@/data/scan'
import { serialsCopy } from '@/data/serials'
import { useScanFlow } from '@/hooks/use-scan-flow'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { scannerWords } from '@/lib/new-code'
import { PRODUCT_CODES, SERIAL_CODES } from '@/lib/scan-kinds'

/**
 * Scan (Figma V2 "Stock · scan"): the camera reads a label, then the same steps as a typed code.
 * Reading a code only looks it up. A code no product has is put on one here (Figma 1410:3860);
 * `code` is one that was typed on Add stock and starts there.
 */
export default function ScanScreen() {
  // Hooks
  const copy = useCopy(scanCopy, scanHi)
  const words = useCopy(newCodeCopy, newCodeHi)
  const { scan: serialWords } = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const { code: typed } = useLocalSearchParams<{ code?: string }>()
  const scan = useScanFlow(typed ?? null)

  // Event handlers
  const handleClose = () => {
    if (router.canGoBack()) router.back()
    else router.replace('/add-stock')
  }

  // Early returns
  const { flow, fresh, scanner, open, ready, serials } = scan
  const { now } = fresh
  const names = now ? scannerWords(now, words) : null
  const header = (
    <PageHeader back eyebrow={names?.eyebrow ?? copy.eyebrow} title={names?.title ?? copy.title} />
  )
  if (!flow.ready) {
    return (
      <Screen header={header} withTabBar={false}>
        <StockAccess flow={flow} />
      </Screen>
    )
  }
  const blind = !scanner.permission?.granted || scanner.broken
  const steps = now ? (
    <NewCodeSteps
      flow={fresh}
      now={now}
      locationId={flow.location.data?.id ?? null}
      typing={blind}
      onAgain={blind ? handleClose : scan.again}
      onNext={blind ? handleClose : scan.next}
      onFinish={handleClose}
    />
  ) : null
  if (blind) {
    return (
      <Screen header={header} withTabBar={false}>
        {steps ?? <ScanAsk scanner={scanner} onType={handleClose} />}
      </Screen>
    )
  }

  // Render logic
  const scanned = fresh.round.batch.scans.length
  const hint = !open
    ? copy.hint
    : ready
      ? words.ready
      : now?.step === 'round' && !fresh.unsure
        ? scanned > 0
          ? fill(words.round.hint, { n: count(scanned) })
          : words.round.hintNone
        : now?.step === 'label'
          ? serialWords.hint
          : null

  return (
    <ScanStage
      scanner={scanner}
      codes={serials ? SERIAL_CODES : PRODUCT_CODES}
      eyebrow={names?.eyebrow ?? copy.eyebrow}
      title={names?.title ?? copy.title}
      hint={scanner.shopBarcode && serials ? serialWords.shopBarcode : hint}
      high={open}
      onClose={handleClose}
    >
      {open ? (
        <ScanPanel>
          {steps}
          {scan.notProduct ? (
            <EmptyCard icon={SearchX} title={copy.notProductTitle} body={copy.notProductBody} />
          ) : (
            <StockResults flow={flow} />
          )}
          {now ? null : (scan.notProduct || flow.failure) && !flow.added ? (
            <View className="gap-2">
              <PillButton label={copy.again} tone="strong" onPress={scan.again} />
              <PillButton label={copy.type} tone="light" onPress={handleClose} />
            </View>
          ) : (
            <PillButton
              label={flow.added ? copy.next : copy.another}
              tone={flow.added ? 'strong' : 'light'}
              onPress={scan.next}
            />
          )}
        </ScanPanel>
      ) : null}
    </ScanStage>
  )
}

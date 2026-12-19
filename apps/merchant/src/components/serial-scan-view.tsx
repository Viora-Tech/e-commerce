import type { BarcodeType } from 'expo-camera'
import { useRouter } from 'expo-router'
import { type ReactNode, useState } from 'react'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import type { Scanner } from '@/hooks/use-scanner'
import { useCopy } from '@/lib/copy'
import PageHeader from './page-header'
import PillButton from './pill-button'
import ScanAsk from './scan-ask'
import ScanPanel from './scan-panel'
import ScanStage from './scan-stage'
import Screen from './screen'
import SerialEntry from './serial-entry'

type SerialScanViewProps = {
  scanner: Scanner
  eyebrow: string
  title: string
  hint: string
  /** The button beside a typed number. */
  entryLabel: string
  busy?: boolean
  onSerial: (serial: string) => void
  /** The result or the list so far. */
  children: ReactNode
}

/**
 * The shop barcodes (EAN, UPC) are read only to say that they are not a serial: every box of a
 * product carries the same one (`serials` in hooks/use-scanner.ts).
 */
const SERIAL_CODES: BarcodeType[] = [
  'code128',
  'code39',
  'code93',
  'codabar',
  'qr',
  'datamatrix',
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
]

/**
 * Scanning serials (Figma "Serial numbers · app" 1376:9385): the camera on top, the card in a
 * sheet under it, and a typed number in the same place. Without the camera it is an ordinary page
 * with the field, so every step also works by typing.
 */
export default function SerialScanView({
  scanner,
  eyebrow,
  title,
  hint,
  entryLabel,
  busy = false,
  onSerial,
  children,
}: SerialScanViewProps) {
  // Hooks
  const { scan: copy } = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const [typing, setTyping] = useState(false)

  // Event handlers
  const handleClose = () => {
    if (router.canGoBack()) router.back()
    else router.replace('/serials')
  }

  // Render logic
  const entry = <SerialEntry label={entryLabel} busy={busy} onSerial={onSerial} />

  // Early returns
  if (!scanner.permission?.granted || scanner.broken) {
    return (
      <Screen header={<PageHeader back eyebrow={eyebrow} title={title} />} withTabBar={false}>
        <ScanAsk scanner={scanner} words={copy.ask} />
        {entry}
        {children}
      </Screen>
    )
  }

  return (
    <ScanStage
      scanner={scanner}
      codes={SERIAL_CODES}
      eyebrow={eyebrow}
      title={title}
      hint={scanner.shopBarcode ? copy.shopBarcode : hint}
      high
      onClose={handleClose}
    >
      <ScanPanel>
        {children}
        {typing ? entry : null}
        <PillButton
          label={typing ? copy.hideType : copy.type}
          tone="light"
          onPress={() => setTyping(!typing)}
        />
      </ScanPanel>
    </ScanStage>
  )
}

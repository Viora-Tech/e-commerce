import { type BarcodeType, CameraView } from 'expo-camera'
import { StatusBar } from 'expo-status-bar'
import { X, Zap, ZoomIn } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scanHi } from '@/data/hi/scan'
import { scanCopy } from '@/data/scan'
import type { Scanner } from '@/hooks/use-scanner'
import { useCopy } from '@/lib/copy'
import ScanButton from './scan-button'
import ScanFrame from './scan-frame'

type ScanStageProps = {
  scanner: Scanner
  /** Fewer kinds means fewer wrong reads. */
  codes: BarcodeType[]
  eyebrow: string
  title: string
  /** Under the frame; null hides the frame too (a result covers the camera). */
  hint: string | null
  /** A panel stays open while scanning, so the frame sits in the part above it. */
  high?: boolean
  /** The panel over the camera. */
  children?: ReactNode
  onClose: () => void
}

/** The header's height with the gap under it, in dp. */
const UNDER_HEADER_DP = 96

/** The camera filling the screen with its header, torch and frame (Figma V2 "Scan"). */
export default function ScanStage({
  scanner,
  codes,
  eyebrow,
  title,
  hint,
  high = false,
  children,
  onClose,
}: ScanStageProps) {
  // Hooks
  const copy = useCopy(scanCopy, scanHi)
  const insets = useSafeAreaInsets()

  return (
    <View className="flex-1 bg-night">
      <StatusBar style="light" />
      {scanner.running ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={scanner.torch}
          zoom={scanner.zoom}
          barcodeScannerSettings={{ barcodeTypes: codes }}
          onBarcodeScanned={scanner.handleScanned}
          onMountError={scanner.handleBroken}
        />
      ) : null}
      {hint === null ? null : (
        <View
          pointerEvents="none"
          style={high ? { paddingTop: insets.top + UNDER_HEADER_DP } : undefined}
          className={`absolute inset-0 items-center gap-5 px-4 ${high ? '' : 'justify-center'}`}
        >
          <ScanFrame />
          <View className="rounded-full bg-scrim px-3.5 py-2">
            <Text
              accessibilityLiveRegion="polite"
              className="text-center font-body-medium text-note text-on-night"
            >
              {hint}
            </Text>
          </View>
        </View>
      )}
      <View
        style={{ paddingTop: insets.top }}
        className="absolute inset-x-0 top-0 flex-row items-center bg-scrim"
      >
        <View className="flex-1 flex-row items-center gap-2.5 px-4 pb-3.5 pt-2">
          <ScanButton icon={X} label={copy.close} onPress={onClose} />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text
              numberOfLines={1}
              className="font-body-medium text-eyebrow uppercase tracking-eyebrow text-on-night"
            >
              {eyebrow}
            </Text>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              className="font-body-semibold text-page tracking-name text-on-night"
            >
              {title}
            </Text>
          </View>
          <ScanButton
            icon={ZoomIn}
            label={copy.zoom}
            on={scanner.zoom > 0}
            onPress={scanner.cycleZoom}
          />
          <ScanButton
            icon={Zap}
            label={copy.torch}
            on={scanner.torch}
            onPress={scanner.toggleTorch}
          />
        </View>
      </View>
      {children}
    </View>
  )
}

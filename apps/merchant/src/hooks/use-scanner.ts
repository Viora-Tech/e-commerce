import { type BarcodeScanningResult, useCameraPermissions } from 'expo-camera'
import { useIsFocused } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { tapHaptic } from '@/lib/motion'
import { cleanCode, nextScan, OPEN_GATE, seeCode } from '@/lib/scan-code'
import { useAppActive } from './use-app-active'

/**
 * The camera side of the scanner: its permission, whether it runs (only while this screen is in
 * front and the app is open), the torch, and one read per label. `onCode` gets the clean code, or
 * null for a code that cannot be a product's. `every` hands over every read at once, for a list of
 * boxes scanned one after another: the caller tells a label still in view from a new one.
 */
export function useScanner(
  onCode: (code: string | null) => void,
  { every = false }: { every?: boolean } = {},
) {
  const [permission, request, refresh] = useCameraPermissions()
  const focused = useIsFocused()
  const active = useAppActive()
  const [torch, setTorch] = useState(false)
  const [broken, setBroken] = useState(false)
  const gate = useRef(OPEN_GATE)

  // Back from the phone's settings: the answer may have changed there.
  useEffect(() => {
    if (active) refresh().catch(() => undefined)
  }, [active, refresh])

  const handleScanned = ({ data }: BarcodeScanningResult) => {
    const code = cleanCode(data)
    if (every) {
      onCode(code ?? data)
      return
    }
    const seen = seeCode(gate.current, code ?? data, Date.now())
    gate.current = seen.gate
    if (!seen.read) return
    tapHaptic()
    onCode(code)
  }

  return {
    permission,
    request,
    broken,
    running: focused && active && !!permission?.granted && !broken,
    torch,
    toggleTorch: () => setTorch(!torch),
    handleScanned,
    handleBroken: () => setBroken(true),
    restart: () => setBroken(false),
    /** On to the next label; the one still in view is not read again by itself. */
    next: () => {
      gate.current = nextScan(gate.current)
    },
    /** The member asked for another look, so the same label may be read at once. */
    again: () => {
      gate.current = OPEN_GATE
    },
  }
}

export type Scanner = ReturnType<typeof useScanner>

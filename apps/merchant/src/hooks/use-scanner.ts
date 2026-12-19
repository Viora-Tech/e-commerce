import { type BarcodeScanningResult, useCameraPermissions } from 'expo-camera'
import { useIsFocused } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { tapHaptic } from '@/lib/motion'
import { cleanCode, isShopBarcode, nextScan, OPEN_GATE, seeCode } from '@/lib/scan-code'
import { useAppActive } from './use-app-active'

/**
 * How far the camera zooms for a small label, as the part of its range expo-camera takes. Android
 * counts it from the phone's highest zoom, iPhones along a curve, so each has its own steps.
 */
const ZOOMS = Platform.OS === 'ios' ? [0, 0.15, 0.25] : [0, 0.2, 0.35]

/** How long the note about a shop barcode stays after it was last in view. */
const SHOP_NOTE_MS = 2500

/**
 * The camera side of the scanner: its permission, whether it runs (only while this screen is in
 * front and the app is open), the torch, and one read per label. `onCode` gets the clean code, or
 * null for a code that cannot be a product's. `every` hands over every read at once, for a list of
 * boxes scanned one after another: the caller tells a label still in view from a new one. `serials`
 * reads unit numbers only: a shop barcode is never handed over, it sets `shopBarcode` instead.
 */
export function useScanner(
  onCode: (code: string | null) => void,
  { every = false, serials = false }: { every?: boolean; serials?: boolean } = {},
) {
  const [permission, request, refresh] = useCameraPermissions()
  const focused = useIsFocused()
  const active = useAppActive()
  const [torch, setTorch] = useState(false)
  const [broken, setBroken] = useState(false)
  const [zoom, setZoom] = useState(0)
  const [shopBarcode, setShopBarcode] = useState(false)
  const gate = useRef(OPEN_GATE)
  const noteEnds = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(noteEnds.current), [])

  // Back from the phone's settings: the answer may have changed there.
  useEffect(() => {
    if (active) refresh().catch(() => undefined)
  }, [active, refresh])

  const handleScanned = ({ data, type }: BarcodeScanningResult) => {
    if (serials && isShopBarcode(type)) {
      setShopBarcode(true)
      clearTimeout(noteEnds.current)
      noteEnds.current = setTimeout(() => setShopBarcode(false), SHOP_NOTE_MS)
      return
    }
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
    zoom: ZOOMS[zoom] ?? 0,
    /** One step closer; after the last step back to none. */
    cycleZoom: () => setZoom((zoom + 1) % ZOOMS.length),
    /** The camera sees a product's shop barcode while a serial is asked for. */
    shopBarcode,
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

import { useRef, useState } from 'react'
import { answerHaptic } from '@/lib/motion'
import { findCode } from './use-add-stock'
import { readVariants, type VariantHit } from './use-variant-search'

export type ScanItemState =
  | { kind: 'ready' }
  | { kind: 'looking' }
  | { kind: 'added'; name: string }
  | { kind: 'pick'; hits: VariantHit[] }
  | { kind: 'unknown' | 'failed' }
  | { kind: 'noPrice'; name: string }

/** Looks a scanned code up and hands over the product; several with one code are asked about. */
export function useScanItem(onHit: (hit: VariantHit) => boolean) {
  const [state, setState] = useState<ScanItemState>({ kind: 'ready' })
  // Only the latest read counts: a slow answer never lands after a newer one.
  const turn = useRef(0)

  const pick = (hit: VariantHit) => {
    const added = onHit(hit)
    answerHaptic(added)
    setState({ kind: added ? 'added' : 'noPrice', name: hit.name })
  }

  /** True when the camera may go on; false while one of several has to be picked. */
  const find = async (code: string): Promise<boolean> => {
    turn.current += 1
    const mine = turn.current
    setState({ kind: 'looking' })
    try {
      const matches = await findCode(code)
      const hits = matches.length > 0 ? await readVariants(matches.map((m) => m.variantId)) : []
      if (mine !== turn.current) return true
      const [only] = hits
      if (hits.length === 1 && only) pick(only)
      else if (hits.length > 1) {
        setState({ kind: 'pick', hits })
        return false
      } else {
        answerHaptic(false)
        setState({ kind: 'unknown' })
      }
    } catch {
      if (mine !== turn.current) return true
      answerHaptic(false)
      setState({ kind: 'failed' })
    }
    return true
  }

  const unknown = () => setState({ kind: 'unknown' })
  const reset = () => {
    turn.current += 1
    setState({ kind: 'ready' })
  }

  return { state, find, pick, unknown, reset }
}

import { useRouter } from 'expo-router'
import { useEffect, useEffectEvent } from 'react'
import type { StockFlow } from './use-stock-flow'

/**
 * Leaves the stock steps when the code is not a product's: one piece's serial opens that piece, and
 * a code nobody has is handed to `onNew`. The code is cleared, so coming back starts fresh. With
 * `replace` the piece takes this page's place: a scanner would read the same label again on return.
 */
export function useCodeOutcome(
  flow: StockFlow,
  onNew: (code: string) => void,
  { replace = false }: { replace?: boolean } = {},
) {
  const router = useRouter()

  const act = useEffectEvent(() => {
    const [unit] = flow.units
    if (flow.outcome === 'new') onNew(flow.code)
    else if (flow.outcome === 'unit' && unit) {
      const to = { pathname: '/serial/[id]', params: { id: unit.id } } as const
      if (replace) router.replace(to)
      else router.push(to)
    } else return
    flow.clear()
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the answer to a code is in
  useEffect(() => act(), [flow.outcome, flow.code])
}

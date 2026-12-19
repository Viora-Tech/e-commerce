import { useRef, useState } from 'react'

/**
 * Runs one call at a time: a second tap while the first is on its way is dropped, even before the
 * screen has redrawn. For calls that cost money or reach a courier.
 */
export function useOnce() {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)

  const run = async (call: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await call()
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return { busy, run }
}

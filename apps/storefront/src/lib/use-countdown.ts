import { useEffect, useState } from 'react'

/** Whole seconds left of `seconds` since `since` (a `Date.now()`), ticking down to 0. */
export function useCountdown(since: number, seconds: number): number {
  const [now, setNow] = useState(since)
  // `now` can be older than a fresh `since` until the first tick: never more than the whole wait.
  const left = Math.min(seconds, Math.max(0, Math.ceil(seconds - (now - since) / 1000)))
  const running = left > 0
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `since` restarts the count.
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running, since])
  return left
}

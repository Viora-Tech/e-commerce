import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'

/**
 * A page's open tab, which another page may ask for: Home's "COD to confirm" opens Orders on COD.
 * `at` is new on every press, so asking for the same tab twice works after the member moved on.
 */
export function useAskedTab<T extends string>(tabs: readonly T[], first: T) {
  const { tab: asked, at } = useLocalSearchParams<{ tab?: string; at?: string }>()
  const wanted = tabs.find((t) => t === asked)
  const [tab, setTab] = useState<T>(wanted ?? first)
  const [seen, setSeen] = useState(at)
  if (at !== seen) {
    setSeen(at)
    if (wanted) setTab(wanted)
  }
  return [tab, setTab] as const
}

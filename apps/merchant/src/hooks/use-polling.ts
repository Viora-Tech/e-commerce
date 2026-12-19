import { useIsFocused } from 'expo-router'
import { useAppActive } from './use-app-active'

/** Asks again every `ms` only while this screen is in front and the app is open. */
export function usePolling(ms: number): number | false {
  const focused = useIsFocused()
  const active = useAppActive()
  return focused && active ? ms : false
}

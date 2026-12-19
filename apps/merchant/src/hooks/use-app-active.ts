import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

/** Whether the app is in front; polling stops while it is not. */
export function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== 'background')
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setActive(state === 'active'))
    return () => sub.remove()
  }, [])
  return active
}

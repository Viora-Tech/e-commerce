'use client'

import { useEffect, useRef, useState } from 'react'

/** Online; offline; or just back (the green line that stands for `BACK_MS`). */
export type Connection = 'online' | 'offline' | 'back'

/** How long "Back online" stays (Figma frame 91). */
export const BACK_MS = 3000

/**
 * Whether this browser has a connection, for the line under Customize's top bar. `onBack` runs
 * once each time it returns, before the line goes: the edits made meanwhile are written then.
 */
export function useConnection(onBack: () => void): Connection {
  const [connection, setConnection] = useState<Connection>('online')
  const back = useRef(onBack)
  back.current = onBack

  useEffect(() => {
    let timer: number | null = null
    const clear = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = null
    }
    const offline = () => {
      clear()
      setConnection('offline')
    }
    const online = () => {
      clear()
      setConnection('back')
      back.current()
      timer = window.setTimeout(() => setConnection('online'), BACK_MS)
    }
    if (!navigator.onLine) offline()
    window.addEventListener('offline', offline)
    window.addEventListener('online', online)
    return () => {
      clear()
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', online)
    }
  }, [])

  return connection
}

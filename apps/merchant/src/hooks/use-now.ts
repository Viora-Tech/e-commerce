import { useEffect, useState } from 'react'

/** The time, moving on every `ms`: for words that change on their own ("5 h left to reply"). */
export function useNow(ms = 30_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), ms)
    return () => clearInterval(timer)
  }, [ms])
  return now
}

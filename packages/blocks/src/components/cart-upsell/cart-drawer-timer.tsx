'use client'

import { useEffect, useState } from 'react'
import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import Icon from '../icon'
import type { DrawerLook } from './cart-upsell-types'

type CartDrawerTimerProps = {
  timer: DrawerLook['timer']
  /** The editor's preview: a fixed full countdown, nothing stored. */
  preview?: boolean | undefined
}

/** Where this browser session keeps when its countdown ends. */
const KEY = 'cu-timer-ends'

/** When this session's countdown ends: set once, on the first drawer open, never restarted. */
function sessionEnd(minutes: number): number {
  try {
    const saved = Number(sessionStorage.getItem(KEY))
    if (Number.isFinite(saved) && saved > 0) return saved
    const end = Date.now() + minutes * 60_000
    sessionStorage.setItem(KEY, String(end))
    return end
  } catch {
    // No storage (private mode): a countdown for this page only.
    return Date.now() + minutes * 60_000
  }
}

/** `9:41`, or `1:02:05` past an hour. */
function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/**
 * The urgency timer: one countdown per browser session, started the first time the drawer
 * opens and never reset by a reload. At zero it hides, or shows the merchant's end text. It
 * holds no stock and no price; the words are the merchant's own.
 */
export default function CartDrawerTimer({ timer, preview }: CartDrawerTimerProps) {
  // Hooks
  const [end, setEnd] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (preview) return
    setEnd(sessionEnd(timer.minutes))
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [preview, timer.minutes])

  // Render logic
  const left = preview ? timer.minutes * 60_000 : end === null ? null : end - now
  if (left === null) return null
  const over = left <= 0
  if (over && timer.end === 'hide') return null

  return (
    <p
      className="m-0 flex items-center justify-center gap-1.5 border-b border-(--cu-line) px-5 py-2 text-center text-[0.8125rem] font-medium text-(--cu-ink)"
      role="timer"
      aria-live="off"
    >
      <Icon name="clock" size={14} />
      <span className="tabular-nums">
        {over ? timer.endText || copy.timeUp : timer.text.replaceAll('{time}', clock(left))}
      </span>
    </p>
  )
}

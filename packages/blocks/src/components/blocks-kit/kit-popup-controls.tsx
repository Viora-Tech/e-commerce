'use client'

import { useEffect, useRef } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { BK } from '../blocks-theme/blocks-theme-styles'
import Icon from '../icon'

export type PopupTrigger = 'delay' | 'exit' | 'scroll'

export type KitPopupControlsProps = {
  storageKey: string
  trigger: PopupTrigger
  delaySeconds: number
  againDays: number
}

const DAY = 86_400_000

/** Closed recently enough that it stays shut (`againDays` 0: never remembered). */
const closedRecently = (key: string, days: number) => {
  if (days <= 0) return false
  try {
    const at = Number(localStorage.getItem(key))
    return Number.isFinite(at) && at > 0 && Date.now() - at < days * DAY
  } catch {
    return false
  }
}

/** Opens a `KitPopup` on its trigger, closes it on the button, Escape or a click outside. */
export default function KitPopupControls({
  storageKey,
  trigger,
  delaySeconds,
  againDays,
}: KitPopupControlsProps) {
  // Hooks
  const ref = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const overlay = ref.current?.closest<HTMLElement>('[data-kit-popup]')
    if (!overlay || closedRecently(storageKey, againDays)) return
    let shown = false
    const open = () => {
      if (shown) return
      shown = true
      overlay.hidden = false
      ref.current?.focus()
    }
    const close = () => {
      overlay.hidden = true
      try {
        localStorage.setItem(storageKey, String(Date.now()))
      } catch {}
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !overlay.hidden) close()
    }
    const onOutside = (e: MouseEvent) => {
      if (e.target === overlay) close()
    }
    const onLeave = (e: MouseEvent) => {
      if (e.clientY <= 0) open()
    }
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight
      if (max > 0 && window.scrollY / max >= 0.5) open()
    }
    ref.current?.addEventListener('click', close)
    document.addEventListener('keydown', onKey)
    overlay.addEventListener('click', onOutside)
    const timer = trigger === 'delay' ? window.setTimeout(open, delaySeconds * 1000) : 0
    if (trigger === 'exit') document.addEventListener('mouseout', onLeave)
    if (trigger === 'scroll') window.addEventListener('scroll', onScroll, { passive: true })
    const button = ref.current
    return () => {
      window.clearTimeout(timer)
      button?.removeEventListener('click', close)
      document.removeEventListener('keydown', onKey)
      overlay.removeEventListener('click', onOutside)
      document.removeEventListener('mouseout', onLeave)
      window.removeEventListener('scroll', onScroll)
    }
  }, [storageKey, trigger, delaySeconds, againDays])

  return (
    <button
      ref={ref}
      type="button"
      aria-label={copy.popup.close}
      className={`absolute top-3 right-3 flex size-8 cursor-pointer items-center justify-center rounded-full border-0! bg-transparent! text-(--muted-foreground)! hover:text-(--foreground)! ${BK.focus}`}
    >
      <Icon name="close" size={16} />
    </button>
  )
}

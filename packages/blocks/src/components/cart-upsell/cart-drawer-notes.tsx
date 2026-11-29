'use client'

import { useEffect, useState } from 'react'

type CartDrawerNotesProps = {
  title: string
  placeholder: string
  /** The editor's preview: nothing is stored. */
  preview?: boolean | undefined
}

/** Where the note waits until checkout picks it up (storefront `lib/cart-note.ts`, same key). */
const CART_NOTE_KEY = 'cu-order-note'
const MAX_NOTE = 500

/**
 * Upcart's Additional notes: a note field under its title. What the shopper types is kept in
 * this browser and checkout's order note starts with it (when the store has order notes on).
 */
export default function CartDrawerNotes({ title, placeholder, preview }: CartDrawerNotesProps) {
  // Hooks
  const [note, setNote] = useState('')
  useEffect(() => {
    if (preview) return
    try {
      setNote(window.localStorage.getItem(CART_NOTE_KEY) ?? '')
    } catch {
      // Storage blocked: the field starts empty.
    }
  }, [preview])

  // Event handlers
  const handleChange = (value: string) => {
    setNote(value)
    if (preview) return
    try {
      if (value.trim()) window.localStorage.setItem(CART_NOTE_KEY, value)
      else window.localStorage.removeItem(CART_NOTE_KEY)
    } catch {
      // Storage blocked: the note stays on screen only.
    }
  }

  // Render logic
  return (
    <div className="flex flex-col gap-1.5 px-4 py-3">
      <label htmlFor="cu-order-note" className="text-[0.8125rem] font-medium text-(--cu-ink)">
        {title}
      </label>
      <textarea
        id="cu-order-note"
        rows={2}
        maxLength={MAX_NOTE}
        value={note}
        placeholder={placeholder}
        onChange={(e) => handleChange(e.target.value)}
        className="w-full resize-none rounded-(--cu-radius) border border-(--cu-line) bg-(--cu-bg) px-3 py-2 text-[0.8125rem] text-(--cu-ink) outline-none focus:border-(--cu-ink)"
      />
    </div>
  )
}

'use client'

import { useEffect, useState } from 'react'
import { NOTE } from './blocks-cart-styles'

type BlocksCartPageNoteProps = {
  label: string
  placeholder: string
  /** The editor's canvas: nothing is stored. */
  editing: boolean
}

/** The same key the Cart drawer's notes use; checkout starts its order note with it. */
const CART_NOTE_KEY = 'cu-order-note'
const MAX_NOTE = 500

/**
 * A note for the order. What the shopper types waits in this browser and checkout's order note
 * starts with it (the Cart drawer's Additional notes, same key, `lib/cart-note.ts`).
 */
export default function BlocksCartPageNote({
  label,
  placeholder,
  editing,
}: BlocksCartPageNoteProps) {
  // Hooks
  const [note, setNote] = useState('')
  useEffect(() => {
    if (editing) return
    try {
      setNote(window.localStorage.getItem(CART_NOTE_KEY) ?? '')
    } catch {
      // Storage blocked: the field starts empty.
    }
  }, [editing])

  // Event handlers
  const handleChange = (value: string) => {
    setNote(value)
    if (editing) return
    try {
      if (value.trim()) window.localStorage.setItem(CART_NOTE_KEY, value)
      else window.localStorage.removeItem(CART_NOTE_KEY)
    } catch {
      // Storage blocked: the note stays on screen only.
    }
  }

  return (
    <div className={NOTE.root}>
      <label htmlFor="blocks-cart-note" className={NOTE.label}>
        {label}
      </label>
      <textarea
        id="blocks-cart-note"
        rows={3}
        maxLength={MAX_NOTE}
        value={note}
        placeholder={placeholder}
        onChange={(e) => handleChange(e.target.value)}
        className={NOTE.input}
      />
    </div>
  )
}

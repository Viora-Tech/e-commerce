'use client'

import { useEffect, useId, useState } from 'react'
import { cartContent } from '@/data/cart'
import { readCartNote, writeCartNote } from '@/lib/cart-note'

/**
 * Theme settings → Cart → Order note: a note box above the total. What the shopper types waits in
 * this browser and checkout's order note starts with it (while the store has order notes on).
 */
export default function CartNote() {
  // Hooks
  const id = useId()
  const [note, setNote] = useState('')
  useEffect(() => setNote(readCartNote()), [])

  // Event handlers
  const handleChange = (value: string) => {
    setNote(value)
    writeCartNote(value)
  }

  // Render logic
  return (
    <div className="field">
      <label htmlFor={id} className="field__label">
        {cartContent.note.label}
      </label>
      <textarea
        id={id}
        rows={2}
        maxLength={500}
        value={note}
        placeholder={cartContent.note.placeholder}
        onChange={(e) => handleChange(e.target.value)}
        className="field__input h-auto! resize-none py-2"
      />
    </div>
  )
}

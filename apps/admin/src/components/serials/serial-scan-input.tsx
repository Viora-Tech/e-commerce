'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { packSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'

type SerialScanInputProps = {
  id: string
  onScan: (serial: string) => void
}

/**
 * The field a USB scanner types into: the code, then Enter. It empties itself and keeps the
 * cursor, so the next box can be scanned straight away. Never disabled while a scan is checked:
 * that would drop the cursor and lose the next code.
 */
export default function SerialScanInput({ id, onScan }: SerialScanInputProps) {
  // Hooks
  const copy = useCopy(packSerialsContent)
  const ref = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  useEffect(() => {
    // Ready to scan, unless the packer is already typing somewhere else.
    const at = document.activeElement
    if (!at || at === document.body || at instanceof HTMLButtonElement) {
      ref.current?.focus({ preventScroll: true })
    }
  }, [])

  // Event handlers
  const handleSubmit = () => {
    if (value.trim()) onScan(value)
    setValue('')
    ref.current?.focus()
  }
  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    handleSubmit()
  }

  // Render logic
  return (
    <div className="flex items-center gap-2">
      <Input
        ref={ref}
        id={id}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={copy.placeholder}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        className="min-w-0 flex-1 font-mono"
      />
      <Button type="button" variant="outline" disabled={!value.trim()} onClick={handleSubmit}>
        {copy.add}
      </Button>
    </div>
  )
}

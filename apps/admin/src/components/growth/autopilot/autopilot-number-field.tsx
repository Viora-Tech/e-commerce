'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { useState } from 'react'

type AutopilotNumberFieldProps = {
  label: string
  help?: string | undefined
  value: number
  min: number
  max: number
  saveLabel: string
  /** Resolves once saved; the caller closes the popover. */
  onSave: (next: number) => Promise<void>
}

/** A whole number between `min` and `max`, or the current value when the field is not one. */
function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const n = Number.parseInt(raw, 10)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/** The editor behind a number pill on Autopilot's Configuration (emails, campaigns, discount). */
export default function AutopilotNumberField({
  label,
  help,
  value,
  min,
  max,
  saveLabel,
  onSave,
}: AutopilotNumberFieldProps) {
  // Hooks
  const [draft, setDraft] = useState(String(value))
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleSave = async () => {
    setBusy(true)
    try {
      await onSave(clampInt(draft, min, max, value))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  return (
    <>
      <Label className="flex flex-col items-start gap-1.5 font-normal">
        <span className="text-body text-foreground">{label}</span>
        <Input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        {help ? <span className="text-caption text-muted-foreground">{help}</span> : null}
      </Label>
      <Button size="sm" className="self-end" loading={busy} onClick={() => void handleSave()}>
        {saveLabel}
      </Button>
    </>
  )
}

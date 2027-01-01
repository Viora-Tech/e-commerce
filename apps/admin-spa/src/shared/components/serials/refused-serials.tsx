'use client'

import { serialAddContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'

type RefusedSerialsProps = {
  /** What the API refused, each with its reason in plain words. */
  refused: { serial: string; message: string }[]
}

/** The serials that were not added and why, under their count. */
export default function RefusedSerials({ refused }: RefusedSerialsProps) {
  // Hooks
  const copy = useCopy(serialAddContent)

  // Early returns
  if (refused.length === 0) return null

  // Render logic
  return (
    <section role="alert" className="flex min-w-0 flex-col gap-2">
      <h3 className="text-body-strong text-danger">{copy.refused(refused.length)}</h3>
      <ul className="flex max-h-60 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {refused.map((r, i) => (
          <li
            key={`${r.serial}-${i.toString()}`}
            className="flex min-w-0 flex-col gap-0.5 px-3 py-2"
          >
            <span className="font-mono text-body wrap-anywhere">{r.serial}</span>
            <span className="text-caption text-muted-foreground">{r.message}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

'use client'

import { permissions } from '@commerce/core/permissions'
import { CheckIcon, TriangleAlert, X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { packSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import SerialScanInput from './serial-scan-input'
import type { PackScan } from './use-pack-scan'

type PackSerialsProps = { scan: PackScan }

const FIELD = 'pack-serial'

/**
 * The scan box while packing: one field for every item that tracks serials, what each item still
 * needs, and what was wrong with the last scan. Draws nothing when no item tracks serials.
 */
export default function PackSerials({ scan }: PackSerialsProps) {
  // Hooks
  const copy = useCopy(packSerialsContent)
  const { hasPermission } = usePermissions()

  // Early returns
  if (scan.items.length === 0) return null

  // Render logic
  const { notice, missing, problem } = scan
  const unknown = hasPermission(permissions.INVENTORY_WRITE) ? notice?.unknown : undefined

  return (
    <section aria-label={copy.title} className="flex min-w-0 flex-col gap-3">
      <Field>
        <FieldLabel htmlFor={FIELD} className="flex items-center gap-2">
          {copy.field}
          {scan.checking ? <Spinner className="size-3.5" /> : null}
        </FieldLabel>
        <SerialScanInput id={FIELD} onScan={scan.onScan} />
      </Field>
      {notice ? (
        <Alert tone="danger" role="alert">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription className="flex flex-col items-start gap-2 wrap-anywhere">
            {notice.message}
            {unknown && unknown.as.length > 0 ? (
              <span className="flex flex-wrap gap-2">
                {unknown.as.map((i) => (
                  <Button
                    key={`${i.lineId}:${i.variantId}`}
                    variant="outline"
                    size="sm"
                    className="max-w-full"
                    onClick={() => {
                      scan.onAdd(unknown.serial, i.variantId)
                      document.getElementById(FIELD)?.focus()
                    }}
                  >
                    <span className="truncate">
                      {unknown.as.length === 1 ? copy.addAndPack : copy.addAs(i.name)}
                    </span>
                  </Button>
                ))}
              </span>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {scan.items.map((i) => {
          const done = i.serials.length === i.units
          return (
            <li
              key={`${i.lineId}:${i.variantId}`}
              className="flex min-w-0 flex-col gap-2 px-3 py-2.5"
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-body" title={i.name}>
                    {i.name}
                  </span>
                  {i.partOf ? (
                    <span className="truncate text-caption text-muted-foreground">
                      {copy.partOf(i.partOf)}
                    </span>
                  ) : null}
                </span>
                <span
                  aria-live="polite"
                  className={cn(
                    'flex shrink-0 items-center gap-1 text-caption tabular-nums',
                    done ? 'text-success' : 'text-muted-foreground',
                  )}
                >
                  {done ? <CheckIcon className="size-3.5" aria-hidden="true" /> : null}
                  {copy.progress(i.serials.length, i.units)}
                </span>
              </span>
              {i.serials.length > 0 ? (
                <span className="flex flex-wrap gap-1.5">
                  {i.serials.map((serial) => (
                    <span
                      key={serial}
                      className="flex min-w-0 items-center gap-1 rounded-md border border-border bg-muted py-0.5 pr-0.5 pl-2 font-mono text-caption"
                    >
                      <span className="min-w-0 wrap-anywhere">{serial}</span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={copy.remove(serial)}
                        onClick={() => scan.onRemove(serial)}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </span>
                  ))}
                </span>
              ) : null}
            </li>
          )
        })}
      </ul>
      {problem ? (
        <p className="text-caption text-danger">{problem}</p>
      ) : missing > 0 ? (
        <p className="text-caption text-warning">{copy.missing(missing)}</p>
      ) : null}
    </section>
  )
}

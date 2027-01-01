'use client'

import { Printer } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { serialStickersContent } from '@/data/serial-stickers'
import { receiveSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'

type ReceiveLineSerialsProps = {
  /** The product, for the buttons' spoken names. */
  name: string
  accepted: number
  /** How many serials were scanned for this line. */
  scanned: number
  /** Our own numbers made for this line and not received yet. */
  made: string[]
  /** How this product got its serials before; null the first time. */
  numbering: 'made' | 'scanned' | null
  onScan: () => void
  onMake: () => void
  onPrint: () => void
}

/** The serials of one line being received: what is done, what is missing, and the next step. */
export default function ReceiveLineSerials({
  name,
  accepted,
  scanned,
  made,
  numbering,
  onScan,
  onMake,
  onPrint,
}: ReceiveLineSerialsProps) {
  // Hooks
  const words = useCopy(receiveSerialsContent)
  const stickers = useCopy(serialStickersContent)

  // Helpers
  const status = (): [string, string | null] => {
    if (scanned > accepted) return [words.tooMany(scanned, accepted), null]
    const range = stickers.range(made[0] ?? '', made.at(-1) ?? '')
    if (accepted === 0) {
      return made.length > 0 ? [words.waiting(made.length), range] : [words.acceptFirst, null]
    }
    if (scanned === 0 && made.length > 0) {
      return [words.made(Math.min(made.length, accepted), accepted), range]
    }
    if (scanned === 0 && numbering === 'made') return [words.sameBarcode, words.ownNumber]
    return [words.progress(done, accepted), done < accepted ? words.stillMissing(left) : null]
  }

  // Render logic
  const over = scanned > accepted
  const done = Math.min(accepted, scanned + made.length)
  const left = accepted - done
  const [title, note] = status()
  const canMake = left > 0 && (numbering !== 'scanned' || made.length > 0)
  const canScan = scanned > 0 || (made.length === 0 && numbering !== 'made')

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div aria-live="polite" className="flex min-w-0 flex-col tabular-nums">
        <p
          className={cn(
            'text-caption',
            over
              ? 'text-danger'
              : accepted === 0 && made.length === 0
                ? 'text-muted-foreground'
                : 'font-medium',
          )}
        >
          {title}
        </p>
        {note ? <p className="text-caption text-muted-foreground">{note}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {made.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`${stickers.again}: ${name}`}
            onClick={onPrint}
          >
            <Printer data-icon="inline-start" aria-hidden="true" />
            {stickers.again}
          </Button>
        ) : null}
        {canScan ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={accepted === 0 && scanned === 0}
            aria-label={`${scanned > 0 ? words.edit : words.add}: ${name}`}
            onClick={onScan}
          >
            {scanned > 0 ? words.edit : words.add}
          </Button>
        ) : null}
        {canMake ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`${stickers.open}: ${name}`}
            onClick={onMake}
          >
            <Printer data-icon="inline-start" aria-hidden="true" />
            {stickers.open}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

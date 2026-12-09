'use client'

import { CheckIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { profitCostsContent } from '@/data/profit-costs'
import { useCopy } from '@/hooks/use-copy'
import type { RealFee } from './costs-form'
import type { FeeRateText } from './fee-rate-row'

type FeeTableRowProps = {
  id: string
  label: string
  value: FeeRateText
  onChange: (value: FeeRateText) => void
  disabled: boolean
  /** Show the fixed rupee input beside the percent. */
  showFixed: boolean
  /** What the gateway really charged for this row in the last 30 days; left out, no line. */
  realFee?: RealFee | undefined
}

const REAL_FEE_DAYS = 30
/** Within 0.1 percentage point of the typed rate counts as close. */
const CLOSE_PERCENT = 0.1

/** One way to pay on a gateway card: its name, the percent and, when shown, a fixed fee. */
export default function FeeTableRow({
  id,
  label,
  value,
  onChange,
  disabled,
  showFixed,
  realFee,
}: FeeTableRowProps) {
  // Hooks
  const copy = useCopy(profitCostsContent)

  // Render logic
  const real = realFee ? (realFee.feeBeforeGstPaise / realFee.amountPaise) * 100 : null
  const typed = value.percent.trim() ? Number(value.percent) : null
  const close =
    real !== null && typed !== null && Number.isFinite(typed)
      ? Math.abs(real - typed) <= CLOSE_PERCENT + 1e-9
      : false

  return (
    <div
      className={cn(
        'grid items-center gap-3 border-border border-t py-2 first:border-t-0',
        showFixed ? 'grid-cols-[1fr_6rem_6rem]' : 'grid-cols-[1fr_6rem]',
      )}
    >
      <div className="flex min-w-0 flex-col">
        <label htmlFor={`${id}-percent`} className="text-body">
          {label}
        </label>
        {real !== null ? (
          <p
            className={cn(
              'flex items-center gap-1 text-caption',
              close ? 'text-muted-foreground' : 'text-warning-foreground dark:text-warning',
            )}
            title={close ? copy.methods.realAvgClose : copy.methods.realAvgFar}
          >
            {copy.methods.realAvg(REAL_FEE_DAYS, real.toFixed(2))}
            {close ? (
              <CheckIcon className="size-3.5" aria-label={copy.methods.realAvgClose} />
            ) : null}
          </p>
        ) : null}
      </div>
      <Input
        size="sm"
        id={`${id}-percent`}
        inputMode="decimal"
        aria-label={`${label}, ${copy.percent}`}
        value={value.percent}
        disabled={disabled}
        onChange={(e) => onChange({ ...value, percent: e.target.value })}
      />
      {showFixed ? (
        <Input
          size="sm"
          id={`${id}-fixed`}
          inputMode="decimal"
          aria-label={`${label}, ${copy.fixed}`}
          value={value.fixed}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, fixed: e.target.value })}
        />
      ) : null}
    </div>
  )
}

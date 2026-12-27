import { cn } from '@commerce/ui/lib/utils'
import type { RecapContent } from '@/data/recap'
import { RECAP_MUTED } from '@/lib/recap-classes'
import { SHARE_STAT_MAX, type ShareStat, type ShareStatKey } from '@/lib/recap-share-stats'

type RecapStatPickerProps = {
  options: ShareStat[]
  chosen: ShareStatKey[]
  onChange: (next: ShareStatKey[]) => void
  copy: RecapContent
}

/**
 * "Pick what goes on your card" (Figma 8 "06 Share"): the story's stats as toggle buttons, up to
 * three at once, the chosen ones outlined in violet with a tick.
 */
export default function RecapStatPicker({ options, chosen, onChange, copy }: RecapStatPickerProps) {
  // Event handlers
  const handleToggle = (key: ShareStatKey) => {
    if (chosen.includes(key)) {
      if (chosen.length > 1) onChange(chosen.filter((k) => k !== key))
    } else if (chosen.length < SHARE_STAT_MAX) {
      onChange(options.map((o) => o.key).filter((k) => k === key || chosen.includes(k)))
    }
  }

  // Render logic
  const full = chosen.length >= SHARE_STAT_MAX
  return (
    <div className="mt-4">
      <p className="flex justify-between font-recap-body text-[0.8125rem]">
        <span className="font-medium text-recap-text">{copy.share.pick}</span>
        <span className="text-recap-muted">{copy.share.picked(chosen.length, SHARE_STAT_MAX)}</span>
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {options.map((o) => {
          const on = chosen.includes(o.key)
          return (
            <button
              key={o.key}
              type="button"
              aria-pressed={on}
              disabled={!on && full}
              onClick={() => handleToggle(o.key)}
              className={`relative flex min-h-12 flex-col items-start justify-center rounded-[0.5rem] border px-3 py-1.5 text-left touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-recap-lilac disabled:opacity-50 ${on ? 'border-recap-lilac bg-recap-violet/10' : 'border-recap-line bg-transparent'}`}
            >
              <span className="font-recap-body text-[0.8125rem] font-medium text-recap-text">
                {o.value}
              </span>
              <span className={cn(RECAP_MUTED, 'text-[0.6875rem]')}>{o.label}</span>
              {on ? (
                <svg
                  viewBox="0 0 12 12"
                  className="absolute top-2 right-2 size-3 text-recap-lilac"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.5}
                  aria-hidden
                >
                  <path d="M2.5 6.5l2.2 2.2L9.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}

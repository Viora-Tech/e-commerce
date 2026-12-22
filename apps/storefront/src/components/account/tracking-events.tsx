'use client'

import { useState } from 'react'
import { accountContent } from '@/data/account'
import { ACCOUNT_LINK } from '@/lib/account-classes'

export type TrackingEventRow = { key: string; description: string; when: string }

type TrackingEventsProps = {
  /** Newest first, each already worded for the shopper. */
  events: TrackingEventRow[]
}

const copy = accountContent.order

/** How many scans show before "Show all updates". */
const SHOWN = 5

/**
 * The courier's scans on a rail, the newest in the accent. Only the latest five show at first;
 * a long journey opens with "Show all updates (N)" and folds back with "Show less".
 */
export default function TrackingEvents({ events }: TrackingEventsProps) {
  // Hooks
  const [open, setOpen] = useState(false)

  // Render logic
  const shown = open ? events : events.slice(0, SHOWN)
  const more = events.length > SHOWN

  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-col" id="tracking-events">
        {shown.map((e, i) => (
          <li key={e.key} className="relative flex gap-3.5 pb-5 last:pb-0">
            <span className="relative flex w-3 shrink-0 justify-center">
              <span
                className={`mt-1.5 size-2.5 rounded-full ${i === 0 ? 'bg-ck-accent-lift [box-shadow:0_0_0_4px_var(--ck-ring)]' : 'bg-ck-line-strong'}`}
              />
              {i < shown.length - 1 ? (
                <span className="absolute top-4 bottom-[-0.25rem] w-px bg-ck-line-strong" />
              ) : null}
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span
                className={`text-[0.9375rem] ${i === 0 ? 'font-semibold text-ck-ink' : 'text-ck-ink'}`}
              >
                {e.description}
              </span>
              <span className="text-[0.8125rem] text-ck-muted">{e.when}</span>
            </div>
          </li>
        ))}
      </ol>
      {more ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls="tracking-events"
          onClick={() => setOpen(!open)}
          className={`${ACCOUNT_LINK} -mb-2 self-start underline!`}
        >
          {open ? copy.showFewerEvents : copy.showAllEvents(events.length)}
        </button>
      ) : null}
    </div>
  )
}

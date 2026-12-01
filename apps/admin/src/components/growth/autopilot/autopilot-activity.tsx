'use client'

import type { AutopilotProposalView, AutopilotView } from '@commerce/api'
import { History, Sparkle } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import { growthAutopilotContent } from '@/data/growth-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { addDays, istToday } from '@/lib/home-range'
import AutopilotProposalRow from './autopilot-proposal-row'

type AutopilotActivityProps = {
  view: AutopilotView
  onChange: (next: AutopilotView) => void
}

/** One line on the timeline: a proposal, or the moment Autopilot last looked at the store. */
type Entry = { key: string; at: string; proposal: AutopilotProposalView | null }

const TIME = { hour: 'numeric', minute: '2-digit' } as const
const DATE = { day: 'numeric', month: 'short' } as const

const waitingCount = (v: AutopilotView) => v.proposals.filter((p) => p.status === 'proposed').length

/** Newest first, grouped by Indian calendar day. */
function groupByDay(entries: Entry[]): [string, Entry[]][] {
  const groups = new Map<string, Entry[]>()
  for (const e of [...entries].sort((a, b) => b.at.localeCompare(a.at))) {
    const day = istToday(new Date(e.at))
    groups.set(day, [...(groups.get(day) ?? []), e])
  }
  return [...groups.entries()]
}

/**
 * Shopify's Autopilot "Activity": a history glyph and heading, then a timeline grouped by day
 * ("Today") with a dot per line and its time on the right. Our lines are what Autopilot planned,
 * each with approve or dismiss while it waits, and when it last looked at the store. Plan
 * campaigns sits on the heading.
 */
export default function AutopilotActivity({ view, onChange }: AutopilotActivityProps) {
  // Hooks
  const copy = useCopy(growthAutopilotContent)
  const fmt = useFormat()
  const [planning, setPlanning] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  // Helpers
  const run = async (id: string, work: () => Promise<AutopilotView>, done: string) => {
    setBusy(id)
    try {
      onChange(await work())
      toast.success(done)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(null)
    }
  }

  const dayLabel = (day: string) => {
    const today = istToday()
    if (day === today) return copy.activity.today
    if (day === addDays(today, -1)) return copy.activity.yesterday
    return fmt.pattern(`${day}T00:00:00`, DATE)
  }

  // Event handlers
  const handlePlan = async () => {
    setPlanning(true)
    try {
      const next = await api.marketing.autopilot.plan()
      onChange(next)
      toast.success(copy.proposals.planned(Math.max(0, waitingCount(next) - waitingCount(view))))
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setPlanning(false)
    }
  }

  // Render logic
  const p = copy.proposals
  const enabled = view.settings.enabled
  const entries: Entry[] = [
    ...view.proposals.map((proposal) => ({ key: proposal.id, at: proposal.createdAt, proposal })),
    ...(view.plannedAt ? [{ key: 'checked', at: view.plannedAt, proposal: null }] : []),
  ]

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-body-strong text-foreground">
          <History aria-hidden="true" className="size-4 text-muted-foreground" />
          {copy.sections.activity}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          loading={planning}
          disabled={!enabled || planning}
          onClick={() => void handlePlan()}
        >
          <Sparkle aria-hidden />
          {p.plan}
        </Button>
      </div>
      {entries.length === 0 ? (
        <p className="pl-6 text-body text-muted-foreground">
          {enabled ? copy.activity.empty : copy.activity.offEmpty}
        </p>
      ) : (
        groupByDay(entries).map(([day, items]) => (
          <div key={day} className="flex flex-col gap-3">
            <p className="pl-6 text-caption text-muted-foreground">{dayLabel(day)}</p>
            <ol className="relative flex flex-col gap-4 before:absolute before:top-1 before:bottom-1 before:left-[0.28rem] before:w-px before:bg-border">
              {items.map((e) => (
                <li
                  key={e.key}
                  className="relative grid grid-cols-[0.625rem_minmax(0,1fr)_auto] gap-3"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'mt-1.5 size-2.5 rounded-full border-2 border-background',
                      e.proposal?.status === 'proposed' ? 'bg-success' : 'bg-foreground/70',
                    )}
                  />
                  {e.proposal ? (
                    <AutopilotProposalRow
                      proposal={e.proposal}
                      busy={busy !== null}
                      approving={busy === `approve:${e.proposal.id}`}
                      dismissing={busy === `dismiss:${e.proposal.id}`}
                      onApprove={() => {
                        const proposal = e.proposal as AutopilotProposalView
                        void run(
                          `approve:${proposal.id}`,
                          () => api.marketing.autopilot.approve({ id: proposal.id }),
                          proposal.kind === 'automation' ? p.automationOn : p.approved,
                        )
                      }}
                      onDismiss={() => {
                        const proposal = e.proposal as AutopilotProposalView
                        void run(
                          `dismiss:${proposal.id}`,
                          () => api.marketing.autopilot.dismiss({ id: proposal.id }),
                          p.dismissed,
                        )
                      }}
                    />
                  ) : (
                    <p className="text-body text-foreground">{copy.activity.checked}</p>
                  )}
                  <span className="pt-0.5 text-caption text-muted-foreground tabular-nums">
                    {fmt.pattern(e.at, TIME)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ))
      )}
    </section>
  )
}

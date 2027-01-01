'use client'

import { ChevronDown } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Progress } from '@commerce/ui/shadcn/progress'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import { SETUP_STEPS, type SetupStep } from './home-steps'

type HomeSetupGuideProps = {
  done: Record<SetupStep, boolean>
  /** Publish is a button here, not a link; busy while it runs. */
  onPublish: () => void
  busy: boolean
}

const EDITOR = '/apps/cart-upsell/editor'

/** Where each step's button goes: the editor, opened at the section that step is about. */
const HREF: Record<Exclude<SetupStep, 'publish'>, string> = {
  look: `${EDITOR}?section=design`,
  rewards: `${EDITOR}?section=rewards`,
  upsells: `${EDITOR}?section=upsells`,
  addons: `${EDITOR}?section=addons`,
}

/**
 * Upcart's setup guide: "3 of 5 done" and a progress bar in the header, then one row per task
 * (title, a line about it, Done when finished, its button on the right). It starts folded once
 * every task is done; the chevron opens it again.
 */
export default function HomeSetupGuide({ done, onPublish, busy }: HomeSetupGuideProps) {
  // Hooks
  const { home: copy } = useCopy(cartUpsellContent)
  const [open, setOpen] = useState(() => SETUP_STEPS.some((s) => !done[s]))

  // Render logic
  const doneCount = SETUP_STEPS.filter((s) => done[s]).length
  return (
    <DataCard
      title={
        <>
          {copy.guide}
          <span className="text-caption font-normal text-muted-foreground">
            {copy.guideCount(doneCount, SETUP_STEPS.length)}
          </span>
        </>
      }
      action={
        <div className="flex items-center gap-3">
          <Progress
            value={(doneCount / SETUP_STEPS.length) * 100}
            className="w-24 max-sm:hidden sm:w-32"
            aria-label={copy.guideCount(doneCount, SETUP_STEPS.length)}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-expanded={open}
            aria-label={copy.guideToggle}
            onClick={() => setOpen((o) => !o)}
          >
            <ChevronDown
              className={cn('transition-transform duration-150', open && 'rotate-180')}
            />
          </Button>
        </div>
      }
    >
      {open ? (
        <ol className="flex flex-col divide-y divide-line rounded-lg border border-line">
          {SETUP_STEPS.map((s) => (
            <li key={s} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-body-strong">{copy.steps[s].title}</span>
                  {done[s] ? <StatusChip tone="success">{copy.done}</StatusChip> : null}
                </span>
                <span className="text-caption text-muted-foreground">{copy.steps[s].body}</span>
              </span>
              {s === 'publish' ? (
                <Button size="sm" variant="outline" disabled={busy || done[s]} onClick={onPublish}>
                  {copy.steps[s].action}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  nativeButton={false}
                  render={<Link href={HREF[s]} />}
                >
                  {copy.steps[s].action}
                </Button>
              )}
            </li>
          ))}
        </ol>
      ) : null}
    </DataCard>
  )
}

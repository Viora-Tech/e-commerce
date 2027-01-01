'use client'

import { Settings } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { socialContent } from '@/data/social'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { SocialAutomation } from './social-types'

type RoutineSummaryCardProps = {
  automations: SocialAutomation[]
}

/** Home's routine card: on or off, its days and posts a day, and whether new products post. */
export default function RoutineSummaryCard({ automations }: RoutineSummaryCardProps) {
  // Hooks
  const copy = useCopy(socialContent)

  // Render logic
  const h = copy.home
  const routine = automations.find((a) => a.kind === 'routine')
  const newProduct = automations.find((a) => a.kind === 'new_product')
  const on = routine?.enabled ?? false
  const days = routine ? routine.days.map((d) => copy.calendar.weekdays[d] ?? '').join(', ') : ''

  return (
    <DataCard
      className="h-auto"
      title={
        <>
          <span className="whitespace-nowrap">{h.routineTitle}</span>
          <StatusChip tone={on ? 'success' : 'neutral'}>
            {on ? h.routineOn : h.routineOff}
          </StatusChip>
        </>
      }
      action={
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={h.editAutomations}
                nativeButton={false}
                render={<Link href={routes.apps.page('social', 'automations')} />}
              />
            }
          >
            <Settings />
          </TooltipTrigger>
          <TooltipContent side="top">{h.editAutomations}</TooltipContent>
        </Tooltip>
      }
    >
      <div className="flex flex-col gap-2 text-body">
        <p className={on ? 'text-foreground' : 'text-muted-foreground'}>
          {routine && on ? h.routineSummary(days, routine.postsPerDay) : h.routineNone}
        </p>
        <p className="text-caption text-muted-foreground">
          {newProduct?.enabled ? h.newProductOn : h.newProductOff}
        </p>
      </div>
    </DataCard>
  )
}

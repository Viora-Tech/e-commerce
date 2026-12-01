'use client'

import type { AnalyticsTargetView } from '@commerce/api'
import { EyeOff, MoreHorizontal, Pencil, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { analyticsTargetsContent } from '@/data/analytics-targets'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import TargetCard from './target-card'
import { formatTargetValue, periodLabel } from './target-format'

type TargetCardsProps = {
  targets: AnalyticsTargetView[]
  onEdit: (target: AnalyticsTargetView) => void
  /** After a remove or delete, so the list reloads. */
  onChanged: () => void
}

/**
 * The saved targets with "Add to dashboard" on, as cards at the top of the dashboard grid, each
 * with a ⋯ menu: Edit, Remove from dashboard, Delete.
 */
export default function TargetCards({ targets, onEdit, onChanged }: TargetCardsProps) {
  // Hooks
  const copy = useCopy(analyticsTargetsContent)
  const fmt = useFormat()
  const [deleting, setDeleting] = useState<AnalyticsTargetView | null>(null)

  // Event handlers
  const handleRemove = async (target: AnalyticsTargetView) => {
    try {
      await api.analytics.targets.setOnDashboard({ id: target.id, onDashboard: false })
      toast.success(copy.removed)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.actionFailed))
    }
  }

  const handleDelete = async () => {
    if (!deleting) return
    try {
      await api.analytics.targets.delete({ id: deleting.id })
      toast.success(copy.deleted)
      setDeleting(null)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.actionFailed))
      throw err
    }
  }

  // Early returns
  const shown = targets.filter((t) => t.onDashboard)
  if (shown.length === 0) return null

  // Render logic
  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((t) => (
          <TargetCard
            key={t.id}
            name={t.name}
            status={t.status}
            progress={t.progress}
            current={formatTargetValue(fmt, t.metric, t.current)}
            target={formatTargetValue(fmt, t.metric, t.targetValue)}
            period={periodLabel(fmt, t.period)}
            daysLeft={t.daysLeft}
            menu={
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={copy.actions(t.name)}
                  render={<Button variant="ghost" size="icon-sm" />}
                >
                  <MoreHorizontal aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                  <DropdownMenuItem onClick={() => onEdit(t)}>
                    <Pencil aria-hidden="true" />
                    {copy.edit}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => handleRemove(t)}>
                    <EyeOff aria-hidden="true" />
                    {copy.removeFromDashboard}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => setDeleting(t)}>
                    <Trash2 aria-hidden="true" />
                    {copy.remove}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            }
          />
        ))}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={copy.deleteTitle(deleting?.name ?? '')}
        body={copy.deleteBody}
        confirmLabel={copy.remove}
        tone="destructive"
        onConfirm={handleDelete}
      />
    </>
  )
}

'use client'

import {
  AiIcon,
  BadgePercent,
  CircleAlert,
  CircleCheck,
  ExternalLink,
  FileEdit,
  InfoIcon,
  LayoutGrid,
  MessageSquare,
  SquareTerminal,
  TrendingUp,
  TriangleAlert,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { approvalsContent } from '@/data/approvals'
import { assistantContent } from '@/data/assistant'
import type { ActionView } from '@/hooks/use-assistant'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import ActionDiff from './action-diff'
import ActionEditForm from './action-edit-form'

type ActionCardProps = {
  action: ActionView
  onChange: (view: ActionView) => void
}

const TOOL_ICONS: Record<string, typeof AiIcon> = {
  proposeDiscount: BadgePercent,
  proposePriceChange: TrendingUp,
  proposeCollection: LayoutGrid,
  proposeProductUpdate: FileEdit,
  proposeOrderNote: MessageSquare,
  // An admin action an MCP client asked to run (Settings → MCP & API).
  runAdminAction: SquareTerminal,
}

const BADGE: Record<string, 'attention' | 'success' | 'danger' | 'neutral'> = {
  proposed: 'attention',
  executed: 'success',
  failed: 'danger',
  cancelled: 'neutral',
  expired: 'neutral',
  undone: 'neutral',
}

/**
 * A change the assistant prepared, laid out as Beautiful UI's Recommendation Card (MIT,
 * beautifului.dev): the question, what it will do, every value before and after, then Not now,
 * Edit or Accept on the right (no confidence line: the assistant does not give one). Nothing runs until Approve; the card then shows the
 * result, a link to what changed and Undo when the change can be undone.
 *
 * A change waiting in Approvals (the asker's role needs approval for it) shows who asked and
 * when; the asker can only withdraw it, anyone else who may approve sees Reject and Approve.
 */
export default function ActionCard({ action, onChange }: ActionCardProps) {
  // Hooks
  const copy = useCopy(assistantContent)
  const approvals = useCopy(approvalsContent)
  const fmt = useFormat()
  const { member } = usePermissions()
  const router = useRouter()
  const [busy, setBusy] = useState<'approve' | 'edit' | 'cancel' | 'undo' | null>(null)
  const [editing, setEditing] = useState(false)

  // Helpers
  const run = async (kind: NonNullable<typeof busy>, work: () => Promise<ActionView>) => {
    setBusy(kind)
    try {
      const view = await work()
      onChange(view)
      setEditing(false)
      if (view.status === 'failed') toast.error(view.error ?? copy.card.failed)
      // The same change already waits in Approvals: this card closed, nothing new was sent.
      if (view.alreadyRequested) toast.info(approvals.already)
      // Approve on a change the member's role sends for approval: it went to Approvals.
      if (kind === 'approve' && view.status === 'proposed' && view.needsApprover) {
        toast.info(approvals.sent)
      }
      // The page behind the bar shows the change (a new discount in the list, new prices).
      if (view.status === 'executed' || view.status === 'undone') router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.card.failed))
    } finally {
      setBusy(null)
    }
  }

  // Event handlers
  const handleApprove = () => run('approve', () => api.ai.approveAction({ id: action.id }))
  const handleCancel = () => run('cancel', () => api.ai.cancelAction({ id: action.id }))
  const handleUndo = () => run('undo', () => api.ai.undoAction({ id: action.id }))
  const handleSave = (changes: Record<string, string | number | null>) =>
    run('edit', () => api.ai.reviseAction({ id: action.id, changes }))

  // Render logic
  const Icon = TOOL_ICONS[action.tool] ?? AiIcon
  const open = action.status === 'proposed'
  const quiet = action.status === 'cancelled' || action.status === 'expired'
  const asker = member?.userId === action.requestedById
  const waitsForOther = open && action.needsApprover && asker
  const showAsker = action.requestedBy && (action.source === 'mcp' || action.needsApprover)
  const changeCount = action.preview.rows.length + action.preview.more

  return (
    <article
      className={`flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs animate-fade-up motion-reduce:animate-none ${open ? 'border-border-strong' : 'border-border'} ${quiet ? 'opacity-70' : ''}`}
    >
      <div className="flex flex-col px-4 pt-3.5 pb-3.5">
        <header className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            {open && !action.needsApprover ? (
              <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                {copy.card.ask}
              </p>
            ) : null}
            <h3 className="text-card-title font-medium break-words text-ink-strong">
              {action.preview.title}
            </h3>
            {showAsker && action.requestedBy ? (
              <p className="text-caption text-muted-foreground">
                {[
                  approvals.askedBy(action.requestedBy, fmt.when(action.createdAt)),
                  approvals.sources[action.source] ?? action.source,
                ].join(' · ')}
              </p>
            ) : null}
          </div>
          {open && !action.needsApprover ? null : (
            <StatusChip tone={BADGE[action.status] ?? 'neutral'}>
              {copy.card.status[action.status] ?? action.status}
            </StatusChip>
          )}
        </header>

        {action.flagged && open ? (
          <p className="mt-3 flex gap-2 rounded-lg bg-warning/15 px-3 py-2 text-caption text-warning-foreground dark:text-warning">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {copy.card.flagged}
          </p>
        ) : null}

        <div className="mt-3 text-muted-foreground">
          {editing && open ? (
            <ActionEditForm
              fields={action.editable}
              busy={busy !== null}
              onSave={handleSave}
              onBack={() => setEditing(false)}
            />
          ) : (
            <ActionDiff preview={action.preview} />
          )}
          {action.preview.notes.length && !editing ? (
            <ul className="mt-3 flex flex-col gap-1">
              {action.preview.notes.map((note) => (
                <li key={note} className="flex gap-1.5 text-caption text-muted-foreground">
                  <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  {note}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      {waitsForOther && !editing ? (
        <footer className="flex flex-wrap items-center justify-end gap-2 border-border border-t bg-muted/30 px-4 py-2.5">
          <span className="mr-auto text-caption text-muted-foreground">
            {copy.card.waitingForOther}
          </span>
          <Button
            variant="link"
            onClick={handleCancel}
            disabled={busy !== null}
            loading={busy === 'cancel'}
            className="h-auto px-0"
          >
            {copy.card.withdraw}
          </Button>
        </footer>
      ) : null}

      {open && !editing && !waitsForOther ? (
        <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-border border-t px-4 py-2.5">
          <span className="min-w-0 text-caption text-muted-foreground">
            {action.preview.undoable === null
              ? null
              : action.preview.undoable
                ? copy.card.willUndo
                : copy.card.noUndo}
          </span>
          <span className="-mr-0.5 flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleCancel}
              disabled={busy !== null}
              loading={busy === 'cancel'}
            >
              {action.needsApprover ? copy.card.reject : copy.card.notNow}
            </Button>
            {action.editable.length && !action.needsApprover ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditing(true)}
                disabled={busy !== null}
              >
                {copy.card.edit}
              </Button>
            ) : null}
            <Button
              size="sm"
              onClick={handleApprove}
              disabled={busy !== null}
              loading={busy === 'approve'}
            >
              {action.needsApprover
                ? copy.card.approve
                : changeCount > 1
                  ? copy.card.applyChanges(changeCount)
                  : copy.card.accept}
            </Button>
          </span>
        </footer>
      ) : null}

      {action.status === 'executed' || action.status === 'undone' ? (
        <footer className="flex flex-wrap items-center gap-x-3 gap-y-2 border-border border-t bg-muted/30 px-4 py-2.5 text-caption">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 font-medium text-ink-strong">
            <CircleCheck
              className={`size-4 shrink-0 ${action.status === 'executed' ? 'text-success' : 'text-muted-foreground'}`}
              aria-hidden="true"
            />
            {action.status === 'undone' ? action.undoMessage : action.message}
          </span>
          {action.href && action.status === 'executed' ? (
            <Button
              variant="link"
              size="xs"
              nativeButton={false}
              render={<Link href={action.href} />}
              className="h-auto px-0"
            >
              {copy.card.open}
              <ExternalLink className="size-3" aria-hidden="true" />
            </Button>
          ) : null}
          {action.canUndo ? (
            <Button
              variant="outline"
              size="sm"
              onClick={handleUndo}
              disabled={busy !== null}
              loading={busy === 'undo'}
            >
              {copy.card.undo}
            </Button>
          ) : null}
        </footer>
      ) : null}

      {action.status === 'expired' ? (
        <footer className="flex items-center gap-1.5 border-border border-t bg-muted/30 px-4 py-2.5 text-caption text-muted-foreground">
          <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
          {copy.card.expired}
        </footer>
      ) : null}

      {action.status === 'failed' ? (
        <footer className="flex items-center gap-1.5 border-border border-t bg-destructive/5 px-4 py-2.5 text-caption text-destructive">
          <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
          {action.error ?? copy.card.failed}
        </footer>
      ) : null}
    </article>
  )
}

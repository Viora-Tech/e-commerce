'use client'

import type { RolloutAbResults, RolloutView } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { CircleAlert, Clock } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import SaveErrorAlert from '@/components/approvals/save-error-alert'
import PageBody from '@/components/layout/page-body'
import SaveBar from '@/components/layout/save-bar'
import MarketsDetailColumns from '@/components/markets/markets-detail-columns'
import MarketsSection from '@/components/markets/markets-section'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { rolloutsContent } from '@/data/rollouts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import AddChangesDialog, { CHANGE_KINDS, type ChangeKind } from './add-changes-dialog'
import RolloutActions from './rollout-actions'
import RolloutAudienceCard from './rollout-audience-card'
import RolloutBrandingChange from './rollout-branding-change'
import RolloutCatalogsChange from './rollout-catalogs-change'
import RolloutConflictsBanner from './rollout-conflicts-banner'
import RolloutDetailsCard from './rollout-details-card'
import RolloutDiscountsChange from './rollout-discounts-change'
import {
  catalogChangeBp,
  emptyRollout,
  endProblem,
  fromRollout,
  type RolloutFormState,
  toRolloutInput,
} from './rollout-form-state'
import RolloutNotesCard from './rollout-notes-card'
import type { RolloutPageData } from './rollout-page-data'
import RolloutResultsCard from './rollout-results-card'
import RolloutScheduleCard from './rollout-schedule-card'
import RolloutStatusChip from './rollout-status-chip'
import RolloutThemeChange from './rollout-theme-change'
import { useRolloutConflicts } from './use-rollout-conflicts'

type RolloutFormProps = {
  /** The rollout being edited; null creates one. */
  rollout: RolloutView | null
  data: RolloutPageData
  /** A started A/B test's numbers per arm. */
  results?: RolloutAbResults | null
}

const initialForm = (r: RolloutView | null): RolloutFormState =>
  r ? fromRollout(r) : emptyRollout()

/**
 * Create or edit a rollout as a full page (no drawers): name and type, its changes (theme,
 * checkout branding, discounts), when it runs and what happens at the end, with the clashes
 * with other rollouts checked as it is edited.
 */
export default function RolloutForm({ rollout, data, results = null }: RolloutFormProps) {
  // Hooks
  const { title: listTitle, form: copy } = useCopy(rolloutsContent)
  const fmt = useFormat()
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const [form, setForm] = useState<RolloutFormState>(() => initialForm(rollout))
  const [saved, setSaved] = useState(() => JSON.stringify(initialForm(rollout)))
  const [discountsOpen, setDiscountsOpen] = useState(() => form.discounts.length > 0)
  const [catalogsOpen, setCatalogsOpen] = useState(() => form.catalogs.length > 0)
  const [adding, setAdding] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const conflicts = useRolloutConflicts(form, rollout, hasPermission(permissions.ROLLOUTS_MANAGE))

  // Helpers
  const patch = (p: Partial<RolloutFormState>) => setForm((f) => ({ ...f, ...p }))

  // Event handlers
  const handleSave = async () => {
    setAttempted(true)
    if (!form.name.trim() || endProblem(form)) return
    if (form.catalogs.some((c) => catalogChangeBp(c) === null)) return
    setBusy(true)
    setServerError(null)
    const input = toRolloutInput(form)
    try {
      if (!rollout) {
        const created = await api.rollouts.create(input)
        setSaved(JSON.stringify(form))
        toast.success(copy.toasts.created)
        router.replace(routes.rollouts.detail(created.id))
        return
      }
      const fresh = await api.rollouts.update({ ...input, id: rollout.id })
      const next = fromRollout(fresh)
      setForm(next)
      setSaved(JSON.stringify(next))
      setAttempted(false)
      toast.success(copy.toasts.saved)
      router.refresh()
    } catch (err) {
      setServerError(errorText(err, copy.toasts.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = () => {
    const back = JSON.parse(saved) as RolloutFormState
    setForm(back)
    setDiscountsOpen(back.discounts.length > 0)
    setCatalogsOpen(back.catalogs.length > 0)
    setAttempted(false)
    setServerError(null)
  }

  const handleAdd = (kind: ChangeKind) => {
    setAdding(false)
    if (kind === 'theme') patch({ themeId: '' })
    if (kind === 'checkout' && data.checkout) patch({ branding: data.checkout.branding })
    if (kind === 'discounts') setDiscountsOpen(true)
    if (kind === 'catalogs') setCatalogsOpen(true)
  }

  // Render logic
  const status = rollout?.status ?? 'draft'
  const canManage = hasPermission(permissions.ROLLOUTS_MANAGE)
  const changesEditable = canManage && (status === 'draft' || status === 'scheduled')
  const dirty = JSON.stringify(form) !== saved
  const ended = status === 'ended' || status === 'archived'
  const nameError = attempted && !form.name.trim()
  const endError = attempted && endProblem(form)
  const showDiscounts = discountsOpen || form.discounts.length > 0
  const showCatalogs = catalogsOpen || form.catalogs.length > 0
  const added: ChangeKind[] = [
    ...(showCatalogs ? (['catalogs'] as const) : []),
    ...(form.themeId !== null ? (['theme'] as const) : []),
    ...(form.branding ? (['checkout'] as const) : []),
    ...(showDiscounts ? (['discounts'] as const) : []),
  ]
  const noChanges = added.length === 0
  // An A/B test splits theme changes only: the rest apply to every visitor at once (a catalog's
  // prices are never split: checkout must charge every shopper in a market the same).
  const unavailable: ChangeKind[] = [
    ...(data.checkout && !form.audience ? [] : (['checkout'] as const)),
    ...(form.audience ? (['discounts'] as const) : []),
    ...(form.audience || data.catalogs.length === 0 ? (['catalogs'] as const) : []),
  ]
  // A new rollout saves from the save bar, as Shopify's; a saved one has its actions here.
  const headerActions =
    rollout && canManage ? <RolloutActions rollout={rollout} dirty={dirty} /> : null
  // Shopify's "Add changes": a small grey button in the Changes box.
  const addButton = changesEditable ? (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => setAdding(true)}
      disabled={added.length === CHANGE_KINDS.length}
    >
      {copy.changes.add}
    </Button>
  ) : null
  const subtitle = rollout?.endedAt
    ? copy.ended(fmt.dateTime(rollout.endedAt))
    : rollout?.startedAt
      ? copy.started(fmt.dateTime(rollout.startedAt))
      : // The schedule card already says times are IST (audit #83: it showed twice).
        undefined

  return (
    // Shopify's two columns: the rollout on the left, Notes on the right.
    <PageBody>
      <SaveBar
        open={dirty && canManage && !ended}
        message={copy.saveBar.message}
        saveLabel={copy.saveBar.save}
        discardLabel={copy.saveBar.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={busy}
      />
      <MarketsTopBar
        section={{ label: listTitle, href: routes.rollouts.list(), icon: Clock }}
        back={routes.rollouts.list()}
        current={rollout ? rollout.name : copy.newTitle}
        badge={<RolloutStatusChip status={rollout ? rollout.status : 'draft'} />}
        actions={headerActions}
      />
      {rollout?.error ? (
        <Alert tone="danger">
          <CircleAlert />
          <AlertTitle>{copy.error}</AlertTitle>
          <AlertDescription>{rollout.error}</AlertDescription>
        </Alert>
      ) : null}
      {serverError ? <SaveErrorAlert title={copy.toasts.failed} message={serverError} /> : null}
      {changesEditable ? <RolloutConflictsBanner conflicts={conflicts} /> : null}

      <MarketsDetailColumns
        main={
          <>
            {subtitle ? <p className="text-body text-muted-foreground">{subtitle}</p> : null}
            <RolloutDetailsCard
              form={form}
              nameError={nameError}
              nameDisabled={!canManage || ended}
              kindDisabled={!changesEditable}
              onChange={patch}
            />

            <RolloutScheduleCard
              form={form}
              endError={endError}
              startDisabled={!changesEditable}
              endDisabled={!canManage || ended}
              timeline={data.timeline}
              rolloutId={rollout?.id ?? null}
              onChange={patch}
            />

            <MarketsSection title={copy.changes.heading}>
              {changesEditable || noChanges ? null : (
                <p className="border-b px-4 py-2 text-caption text-muted-foreground">
                  {copy.changes.locked}
                </p>
              )}
              {noChanges ? (
                <div className="flex flex-col items-center gap-2 px-4 py-5 text-center">
                  <p className="text-body text-ink-strong">{copy.changes.empty}</p>
                  {addButton}
                </div>
              ) : (
                <div className="flex flex-col gap-4 p-4">
                  {showCatalogs ? (
                    <RolloutCatalogsChange
                      catalogs={form.catalogs}
                      options={data.catalogs}
                      disabled={!changesEditable}
                      onChange={(catalogs) => patch({ catalogs })}
                      onRemove={() => {
                        patch({ catalogs: [] })
                        setCatalogsOpen(false)
                      }}
                    />
                  ) : null}
                  {form.themeId !== null ? (
                    <RolloutThemeChange
                      themeId={form.themeId}
                      themes={data.themes}
                      disabled={!changesEditable}
                      canCopy={hasPermission(permissions.ONLINE_STORE_WRITE)}
                      onChange={(themeId) => patch({ themeId })}
                      onRemove={() => patch({ themeId: null })}
                    />
                  ) : null}
                  {form.branding ? (
                    <RolloutBrandingChange
                      branding={form.branding}
                      orderNotes={data.checkout?.orderNotes ?? false}
                      storeName={data.checkout?.storeName ?? ''}
                      disabled={!changesEditable || !data.checkout}
                      onChange={(branding) => patch({ branding })}
                      onRemove={() => patch({ branding: null })}
                    />
                  ) : null}
                  {showDiscounts ? (
                    <RolloutDiscountsChange
                      discounts={form.discounts}
                      disabled={!changesEditable}
                      onChange={(discounts) => patch({ discounts })}
                      onRemove={() => {
                        patch({ discounts: [] })
                        setDiscountsOpen(false)
                      }}
                    />
                  ) : null}
                  {addButton ? <div className="flex justify-center">{addButton}</div> : null}
                </div>
              )}
            </MarketsSection>

            <RolloutAudienceCard
              audience={form.audience}
              markets={data.markets}
              toggleDisabled={!changesEditable}
              audienceLocked={!changesEditable}
              targetDisabled={!canManage || ended}
              onChange={(audience) => patch({ audience })}
            />

            {results && rollout?.startedAt ? (
              <RolloutResultsCard results={results} outcome={rollout.abOutcome} />
            ) : null}
          </>
        }
        side={
          <RolloutNotesCard
            notes={form.notes}
            disabled={!canManage || ended}
            onChange={(notes) => patch({ notes })}
          />
        }
      />

      <AddChangesDialog
        open={adding}
        added={added}
        unavailable={unavailable}
        onClose={() => setAdding(false)}
        onAdd={handleAdd}
      />
    </PageBody>
  )
}

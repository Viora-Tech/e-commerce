'use client'

import { formSlug } from '@commerce/plugin-forms/types'
import { Copy, ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { AppPageProps } from '@/apps/registry'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeader from '@/components/layout/page-header'
import PageHeaderSkeleton from '@/components/layout/page-header-skeleton'
import SaveBar from '@/components/layout/save-bar'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { formsContent } from '@/data/forms'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import { draftOf, type FormDraft, isDirty, payloadOf } from './form-draft'
import FormFieldsCard from './form-fields-card'
import FormPreview from './form-preview'
import FormSettingsCard from './form-settings-card'
import FormStatusChip from './form-status-chip'

type Saved = Awaited<ReturnType<typeof api.forms.custom.get>>

/**
 * Forms › Edit form: details, fields (dragged into order) and settings in the main column, a live
 * preview beside them. Saved with the SaveBar; the header copies the public link.
 */
export default function FormBuilder({ params }: AppPageProps) {
  // Hooks
  const copy = useCopy(formsContent.builder)
  const router = useRouter()
  const [saved, setSaved] = useState<Saved | null>(null)
  const [draft, setDraft] = useState<FormDraft | null>(null)
  const [origin, setOrigin] = useState('')
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reload` re-runs the load after a failure
  useEffect(() => {
    let cancelled = false
    setFailed(false)
    Promise.all([api.forms.custom.get({ id: params.id ?? '' }), api.store.origin()]).then(
      ([form, o]) => {
        if (cancelled) return
        setSaved(form)
        setDraft(draftOf(form))
        setOrigin(o)
      },
      () => {
        if (!cancelled) setFailed(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [params.id, reload])

  // Event handlers
  const handleChange = (patch: Partial<FormDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d))
  const handleTitle = (title: string) =>
    setDraft((d) => (d ? { ...d, title, slug: d.slugEdited ? d.slug : formSlug(title) } : d))
  const handleSave = async () => {
    if (!saved || !draft) return
    setBusy(true)
    try {
      const next = await api.forms.custom.update({ id: saved.id, ...payloadOf(draft) })
      setSaved(next)
      setDraft(draftOf(next))
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }
  const handleCopy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link)
      toast.success(copy.copied)
    } catch {
      toast.error(copy.copyFailed)
    }
  }
  const handleDelete = async () => {
    if (!saved) return
    setDeleteBusy(true)
    try {
      await api.forms.custom.delete({ id: saved.id })
      toast.success(copy.deleteDialog.done)
      router.push(routes.apps.page('forms'))
    } catch (err) {
      toast.error(errorText(err, copy.deleteDialog.failed))
      setDeleteBusy(false)
    }
  }

  // Early returns
  if ((!saved || !draft) && failed) {
    return (
      <LoadFailedState
        size="page"
        heading={copy.couldNotLoad}
        onRetry={() => setReload((n) => n + 1)}
      />
    )
  }
  if (!saved || !draft) {
    return (
      <div className="flex flex-col gap-5" aria-busy="true">
        <PageHeaderSkeleton back actions={2} />
        <DataCardSkeleton fields={3} />
        <DataCardSkeleton fields={0} lines={4} />
      </div>
    )
  }

  // Render logic
  const link = `${origin.replace(/\/+$/, '')}/forms/${saved.slug}`
  const d = copy.details

  return (
    <div className="mx-auto flex w-full max-w-[72rem] flex-col gap-5">
      <SaveBar
        open={isDirty(draft, saved)}
        message={copy.unsaved}
        saveLabel={copy.save}
        discardLabel={copy.discard}
        onSave={handleSave}
        onDiscard={() => setDraft(draftOf(saved))}
        saving={busy}
      />
      <PageHeader
        title={saved.title}
        back={{ label: copy.back, href: routes.apps.page('forms') }}
        badges={<FormStatusChip status={saved.status} />}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => router.push(routes.apps.page('forms', saved.id, 'submissions'))}
            >
              {copy.submissions}
            </Button>
            <Button variant="outline" onClick={() => handleCopy(link)}>
              <Copy className="size-4" aria-hidden="true" />
              {copy.copyLink}
            </Button>
            {saved.status === 'active' ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={copy.openLink}
                nativeButton={false}
                render={<a href={link} target="_blank" rel="noreferrer" />}
              >
                <ExternalLink className="size-4" aria-hidden="true" />
              </Button>
            ) : null}
          </>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <SettingsCard title={d.title}>
            <SettingsRow label={d.name} htmlFor="form-title">
              <Input
                id="form-title"
                maxLength={120}
                value={draft.title}
                onChange={(e) => handleTitle(e.target.value)}
              />
            </SettingsRow>
            <SettingsRow label={d.description} description={d.descriptionHelp} htmlFor="form-desc">
              <Textarea
                id="form-desc"
                rows={3}
                maxLength={2000}
                value={draft.description}
                onChange={(e) => handleChange({ description: e.target.value })}
              />
            </SettingsRow>
            <SettingsRow label={d.slug} description={d.slugHelp} htmlFor="form-slug">
              <Input
                id="form-slug"
                className="font-mono"
                maxLength={60}
                value={draft.slug}
                onChange={(e) =>
                  handleChange({ slug: e.target.value.toLowerCase(), slugEdited: true })
                }
                onBlur={() => handleChange({ slug: formSlug(draft.slug) })}
              />
            </SettingsRow>
          </SettingsCard>
          <FormFieldsCard fields={draft.fields} onChange={(fields) => handleChange({ fields })} />
          <FormSettingsCard
            status={draft.status}
            settings={draft.settings}
            onStatus={(status) => handleChange({ status })}
            onChange={(settings) => handleChange({ settings })}
          />
          <div>
            <Button
              variant="outline"
              className="text-destructive"
              onClick={() => setDeleting(true)}
            >
              {copy.delete}
            </Button>
          </div>
        </div>
        <div className="min-w-0 lg:sticky lg:top-4">
          <FormPreview draft={draft} />
        </div>
      </div>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={copy.deleteDialog.title}
        body={copy.deleteDialog.body}
        confirmLabel={copy.deleteDialog.confirm}
        tone="destructive"
        busy={deleteBusy}
        onConfirm={handleDelete}
      />
    </div>
  )
}

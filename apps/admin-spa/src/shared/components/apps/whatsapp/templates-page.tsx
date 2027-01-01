'use client'

import { permissions } from '@commerce/core/permissions'
import { CircleAlert, Search } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import NoticeBar from '@/components/layout/notice-bar'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import { appsContent } from '@/data/apps'
import { notificationsSettingsContent } from '@/data/notifications'
import { whatsappAppContent } from '@/data/whatsapp-app'
import { whatsappHomeContent } from '@/data/whatsapp-home'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import TemplateDetailCard from './template-detail-card'
import { type Setup, TEMPLATE_TONE, type Templates } from './whatsapp-state'

const FILTERS = ['all', 'approved', 'pending', 'rejected', 'not_submitted'] as const
type Filter = (typeof FILTERS)[number]

/**
 * Apps → WhatsApp → Templates (CK: WhatsApp Marketing & Chat's Templates list and editor): every
 * message the store can send on WhatsApp with the template Meta must approve for it, searchable
 * and filtered by review status; the picked one opens beside the list on a phone with its exact
 * name, body and values. With the saved WhatsApp Business Account ID an owner submits them from
 * here; without it, the bodies are there to copy into WhatsApp Manager.
 */
export default function WhatsappTemplatesPage() {
  // Hooks
  const copy = useCopy(whatsappAppContent)
  const home = useCopy(whatsappHomeContent)
  const apps = useCopy(appsContent)
  const settingsCopy = useCopy(notificationsSettingsContent)
  const { hasPermission } = usePermissions()
  /** The templates read failed: Try again instead of bars that never fill. */
  const { data, failed, retry, setData } = useLoad<Templates>(() =>
    api.platformApps.whatsappTemplates(),
  )
  const { data: setup } = useLoad<Setup>(() => api.platformApps.whatsappSetup())
  const [busy, setBusy] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [picked, setPicked] = useState<string | null>(null)

  // Helpers
  const labelOf = (id: string) =>
    (settingsCopy.messages as Record<string, { name: string }>)[id]?.name ?? id
  const submit = async (ids: string[], key: string) => {
    setBusy(key)
    try {
      const results = await api.platformApps.submitWhatsappTemplates({ ids })
      const bad = results.filter((r) => !r.ok)
      const sent = results.length - bad.length
      if (sent) toast.success(copy.submit.sent(sent))
      for (const r of bad) if (!r.ok) toast.error(copy.submit.failed(labelOf(r.id), r.error))
      setData(await api.platformApps.whatsappTemplates())
    } catch (err) {
      toast.error(errorText(err, copy.submit.error))
    } finally {
      setBusy(null)
    }
  }

  // Event handlers
  const handleSubmitAll = () => {
    if (!data) return
    const ids = data.templates
      .filter((t) => t.status === 'not_submitted' && t.category === 'UTILITY')
      .map((t) => t.id)
    if (ids.length) void submit(ids, 'all')
  }

  // Render logic
  const words = copy.templates
  const canSubmit = Boolean(
    data?.access === 'live' && data.statusKnown && hasPermission(permissions.SETTINGS_MANAGE),
  )
  const notSubmitted =
    data?.templates.filter((t) => t.status === 'not_submitted' && t.category === 'UTILITY')
      .length ?? 0
  const notice = !data
    ? null
    : data.error
      ? { danger: true, text: words.metaError(data.error) }
      : data.access === 'no_waba'
        ? { danger: false, text: words.noWaba }
        : data.access === 'no_connection'
          ? { danger: false, text: words.noConnection }
          : null
  const needle = query.trim().toLowerCase()
  const shown = (data?.templates ?? []).filter(
    (t) =>
      (filter === 'all' || t.status === filter) &&
      (!needle || `${labelOf(t.id)} ${t.name}`.toLowerCase().includes(needle)),
  )
  const chosen = shown.find((t) => t.id === picked) ?? shown[0]
  const senderName = setup?.connection.verifiedName || setup?.storeName || ''

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={words.title}
        summary={words.intro}
        actions={
          canSubmit && notSubmitted > 0 ? (
            <Button loading={busy === 'all'} onClick={handleSubmitAll} disabled={busy !== null}>
              {words.submitAll}
            </Button>
          ) : null
        }
      />
      {notice ? (
        notice.danger ? (
          <Alert tone="danger">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>{notice.text}</AlertDescription>
          </Alert>
        ) : (
          <NoticeBar>{notice.text}</NoticeBar>
        )
      ) : null}
      {!data && failed ? (
        <LoadFailedState size="page" heading={apps.couldNotLoad.templates} onRetry={retry} />
      ) : !data ? (
        <div className="flex flex-col gap-3" role="status" aria-label={words.loading}>
          <DataCardSkeleton fields={0} lines={6} />
        </div>
      ) : (
        <PageColumns
          main={
            <DataCard title={home.templates.count(data.templates.length)} flush>
              <div className="flex flex-col gap-3 border-hairline border-t p-4">
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={home.templates.search}
                    aria-label={home.templates.search}
                    className="pl-8"
                  />
                </div>
                <ToggleGroup
                  value={[filter]}
                  onValueChange={(v) => setFilter((v[0] as Filter | undefined) ?? 'all')}
                  variant="segmented"
                  aria-label={home.templates.search}
                  className="max-w-full overflow-x-auto"
                >
                  {FILTERS.map((f) => (
                    <ToggleGroupItem key={f} value={f} className="px-3">
                      {home.templates.filters[f]}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
              {shown.length === 0 ? (
                <p className="border-hairline border-t px-4 py-6 text-center text-caption text-muted-foreground">
                  {home.templates.noMatch}
                </p>
              ) : (
                <ul>
                  {shown.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        aria-pressed={chosen?.id === t.id}
                        onClick={() => setPicked(t.id)}
                        className={cn(
                          'flex w-full items-center gap-3 border-hairline border-t px-4 py-3 text-left transition-colors hover:bg-muted/50',
                          chosen?.id === t.id && 'bg-muted/60',
                        )}
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-body font-medium text-ink-strong">
                            {labelOf(t.id)}
                          </span>
                          <code className="truncate font-mono text-caption text-muted-foreground">
                            {t.name}
                          </code>
                        </span>
                        {data.statusKnown || t.status !== 'not_submitted' ? (
                          <StatusChip tone={TEMPLATE_TONE[t.status] ?? 'neutral'}>
                            {words.status[t.status] ?? t.status}
                          </StatusChip>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </DataCard>
          }
          side={
            chosen ? (
              <TemplateDetailCard
                template={chosen}
                label={labelOf(chosen.id)}
                senderName={senderName}
                statusKnown={data.statusKnown}
                submitting={busy === chosen.id}
                onSubmit={canSubmit ? () => void submit([chosen.id], chosen.id) : undefined}
              />
            ) : (
              <NoticeBar>{home.templates.selectHint}</NoticeBar>
            )
          }
        />
      )}
    </div>
  )
}

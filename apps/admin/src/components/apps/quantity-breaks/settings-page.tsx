'use client'

import type { QuantityBreaksSettings } from '@commerce/core/quantity-breaks'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import LeaveGuard from '@/components/layout/leave-guard'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'

const SWITCHES = [
  { key: 'cartChip', label: 'chip', help: 'chipHelp' },
  { key: 'cartNudge', label: 'nudge', help: 'nudgeHelp' },
] as const

/** The app's settings: what the cart says about a deal, and the way to the cards' look. */
export default function QuantityBreakSettingsPage() {
  // Hooks
  const { settings: copy } = useCopy(quantityBreaksContent)
  const { data: saved, failed, retry, setData } = useLoad(() => api.quantityBreaks.settings(), [])
  const [edited, setEdited] = useState<QuantityBreaksSettings | null>(null)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleSave = async () => {
    if (!edited) return
    setSaving(true)
    try {
      setData(await api.quantityBreaks.saveSettings(edited))
      setEdited(null)
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const value = edited ?? saved
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(saved)
  return (
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <LeaveGuard when={dirty && !saving} />
      <PageHeader
        title={copy.title}
        summary={copy.summary}
        save={value ? { dirty, saving, onSave: handleSave, label: copy.save } : undefined}
      />
      {failed ? (
        <LoadFailedState size="page" heading={copy.loadFailed} failed={failed} onRetry={retry} />
      ) : value ? (
        <DataCard title={copy.cartTitle}>
          {SWITCHES.map((s) => (
            <SwitchRow
              key={s.key}
              divided
              label={copy[s.label]}
              description={copy[s.help]}
              checked={value[s.key]}
              onChange={(on) => setEdited({ ...value, [s.key]: on })}
            />
          ))}
        </DataCard>
      ) : (
        <DataCardSkeleton fields={0} lines={3} />
      )}
      <DataCard
        title={copy.cardsTitle}
        action={
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.onlineStore.themes()} />}
          >
            {copy.openEditor}
          </Button>
        }
      >
        <p className="text-body text-muted-foreground">{copy.cardsBody}</p>
      </DataCard>
    </div>
  )
}

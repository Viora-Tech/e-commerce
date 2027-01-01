'use client'

import type { AdsPageState } from '@commerce/core'
import { CheckIcon as Check, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import PageHeader from '@/components/layout/page-header'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import ConnectStep from './connect-step'

type AdsConnectProps = {
  state: Extract<AdsPageState, { kind: 'connect' }>
  onPicked: () => void
}

/** A plain list with a leading icon per line ("What we read", "What we never do"). */
function list(rows: readonly string[], Icon: typeof Check) {
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r} className="flex gap-2 text-body text-foreground">
          <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          {r}
        </li>
      ))}
    </ul>
  )
}

/** Figma 1428:26431: Facebook connected, allow `ads_read`, pick the ad account; what we read and never do. */
export default function AdsConnect({ state, onPicked }: AdsConnectProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()
  const [busy, setBusy] = useState<'allow' | 'pick' | null>(null)
  const [picked, setPicked] = useState<string | null>(state.choices[0]?.id ?? null)

  // Event handlers
  const handleAllow = async () => {
    setBusy('allow')
    try {
      const r = await api.metaAds.connect()
      window.location.assign(r.url)
    } catch (err) {
      toast.error(errorText(err, String(err)))
      setBusy(null)
    }
  }
  const handlePick = async () => {
    if (!picked) return
    setBusy('pick')
    try {
      await api.metaAds.pickAccount({ adAccountId: picked })
      toast.success(copy.connect.pick.done)
      onPicked()
    } catch (err) {
      toast.error(errorText(err, String(err)))
    } finally {
      setBusy(null)
    }
  }

  // Render logic
  const c = copy.connect
  const allowed = state.choices.length > 0
  const items = Object.fromEntries(state.choices.map((a) => [a.id, `${a.name} · ${a.currency}`]))

  return (
    <>
      <PageHeader title={copy.title} summary={copy.summaryIntro} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6 *:h-auto">
          <DataCard title={c.heading} flush>
            <ol className="flex flex-col">
              <ConnectStep
                n={1}
                stepLabel={c.step(1)}
                title={c.facebook.title}
                body={
                  state.catalogSince
                    ? c.facebook.body(state.catalogName ?? '', f.date(state.catalogSince))
                    : c.facebook.bodyNone
                }
                done={Boolean(state.catalogSince)}
                doneLabel={c.done}
              />
              <ConnectStep
                n={2}
                stepLabel={c.step(2)}
                title={c.allow.title}
                body={c.allow.body}
                done={allowed}
                doneLabel={c.done}
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={busy === 'allow'}
                    onClick={handleAllow}
                  >
                    {c.allow.action}
                  </Button>
                }
              />
              <ConnectStep
                n={3}
                stepLabel={c.step(3)}
                title={c.pick.title}
                body={
                  allowed ? (
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                      <Select items={items} value={picked} onValueChange={(v) => setPicked(v)}>
                        <SelectTrigger className="w-full sm:w-72" aria-label={c.pick.title}>
                          <SelectValue placeholder={c.pick.placeholder} />
                        </SelectTrigger>
                        <SelectContent>
                          {state.choices.map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {items[a.id]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        size="sm"
                        loading={busy === 'pick'}
                        disabled={!picked}
                        onClick={handlePick}
                      >
                        {c.pick.action}
                      </Button>
                    </div>
                  ) : (
                    c.pick.body
                  )
                }
                done={false}
                doneLabel={c.done}
              />
            </ol>
          </DataCard>
          <DataCard title={c.showsTitle}>
            <div className="flex flex-col gap-3 rounded-lg bg-muted p-4">
              <span className="text-body font-medium text-ink-strong">{c.asking}</span>
              <div className="flex gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="flex flex-col">
                  <span className="text-body text-foreground">{c.readAds}</span>
                  <span className="text-caption text-muted-foreground">{c.readAdsNote}</span>
                </div>
              </div>
            </div>
            <p className="mt-3 text-caption text-muted-foreground">{c.takeBack}</p>
          </DataCard>
        </div>
        <div className="flex flex-col gap-6 *:h-auto">
          <DataCard title={c.readTitle}>{list(c.read, Check)}</DataCard>
          <DataCard title={c.neverTitle}>{list(c.never, X)}</DataCard>
        </div>
      </div>
    </>
  )
}

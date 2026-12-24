'use client'

import type { RecapAudience, YearRecapSettings } from '@commerce/core/recap'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import { useState } from 'react'
import { toast } from 'sonner'
import DateField from '@/components/fields/date-field'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { yearRecapContent } from '@/data/year-recap'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import RecapSection from './recap-section'

type RecapCounts = { all: number; repeat: number; first: number; email: number; whatsapp: number }
type SendStatus = {
  queued: number
  sent: number
  failed: number
  skipped: number
  nextAt: string | null
}

type SendCardProps = {
  value: YearRecapSettings
  onChange: (patch: Partial<YearRecapSettings>) => void
  counts: RecapCounts
  /** What stops Send for the saved settings (`recapSendProblems`). */
  problems: string[]
  status: SendStatus
  /** Unsaved changes: Send waits for Save. */
  dirty: boolean
  /** Reload the page's state after a send or a stop. */
  onSent: () => void
}

type Confirm = { customers: number; byChannel: { kind: string; count: number }[] }

const AUDIENCES = ['all', 'repeat', 'first'] as const
const num = (n: number) => n.toLocaleString('en-IN')
const conflictCount = (err: unknown) => {
  const e = err as { code?: string; data?: { count?: number } } | null
  return e?.code === 'CONFLICT' && typeof e.data?.count === 'number' ? e.data.count : null
}

/**
 * "Send": who gets it, by email and/or WhatsApp, on which day; "Send me a test"; and Send,
 * which stays off until a date and a channel are saved and always asks to confirm the count.
 */
export default function SendCard({
  value,
  onChange,
  counts,
  problems,
  status,
  dirty,
  onSent,
}: SendCardProps) {
  // Hooks
  const content = useCopy(yearRecapContent)
  const [testing, setTesting] = useState(false)
  const [checking, setChecking] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [sending, setSending] = useState(false)
  const [stopOpen, setStopOpen] = useState(false)

  // Event handlers
  const handleTest = async () => {
    setTesting(true)
    try {
      const r = await api.yearRecap.sendTest({ customerId: null })
      toast.success(content.send.testSent(r.to))
    } catch (err) {
      toast.error(errorText(err, content.send.testFailed))
    } finally {
      setTesting(false)
    }
  }
  const handleAsk = async () => {
    setChecking(true)
    try {
      setConfirm(await api.yearRecap.sendCount())
    } catch (err) {
      toast.error(errorText(err, content.send.sendFailed))
    } finally {
      setChecking(false)
    }
  }
  const handleSend = async () => {
    if (!confirm) return
    setSending(true)
    try {
      const r = await api.yearRecap.send({ expected: confirm.customers })
      toast.success(content.send.queued(num(r.messages)))
      setConfirm(null)
      onSent()
    } catch (err) {
      const changed = conflictCount(err)
      if (changed !== null) {
        toast.error(content.send.changed(num(changed)))
        setConfirm(await api.yearRecap.sendCount().catch(() => null))
      } else toast.error(errorText(err, content.send.sendFailed))
    } finally {
      setSending(false)
    }
  }
  const handleStop = async () => {
    const r = await api.yearRecap.cancel()
    toast.success(content.send.cancelled(r.cancelled))
    setStopOpen(false)
    onSent()
  }

  // Render logic
  const copy = content.send
  const groupCount: Record<RecapAudience, number> = {
    all: counts.all,
    repeat: counts.repeat,
    first: counts.first,
  }
  const blocked = dirty || problems.length > 0
  const reason = dirty
    ? copy.saveFirst
    : problems.map((p) => copy.problems[p as keyof typeof copy.problems] ?? p).join(' ')
  const gift = value.gift
  const giftText =
    gift.kind === 'none'
      ? null
      : gift.kind === 'percent'
        ? content.giftLabel.percent(gift.percent)
        : content.giftLabel.fixed(
            `₹${num(gift.amountPaise / 100)}`,
            gift.minSubtotalPaise ? `₹${num(gift.minSubtotalPaise / 100)}` : null,
          )
  const channels = (confirm?.byChannel ?? [])
    .map((c) => (c.kind === 'email' ? copy.byEmail(c.count) : copy.byWhatsapp(c.count)))
    .join(', ')
  const when =
    value.sendOn && value.sendOn > new Date().toISOString().slice(0, 10)
      ? copy.onDay(value.sendOn)
      : copy.now
  const sentAny = status.sent + status.queued + status.failed > 0
  return (
    <RecapSection title={copy.title} help={copy.help}>
      <div className="flex flex-col gap-2">
        <p className="text-body font-medium text-ink-strong">{copy.who}</p>
        <RadioGroup
          aria-label={copy.who}
          value={value.audience}
          onValueChange={(v) => onChange({ audience: v as RecapAudience })}
        >
          {AUDIENCES.map((a) => (
            <Field key={a} orientation="horizontal">
              <RadioGroupItem id={`recap-aud-${a}`} value={a} />
              <FieldLabel htmlFor={`recap-aud-${a}`} className="flex-1 text-body font-normal">
                {a === 'all' ? copy.all(value.year) : copy[a]}
              </FieldLabel>
              <span className="text-caption text-muted-foreground tabular-nums">
                {copy.count(num(groupCount[a]))}
              </span>
            </Field>
          ))}
        </RadioGroup>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <p className="text-body font-medium text-ink-strong">{copy.how}</p>
        <Field orientation="horizontal">
          <Checkbox
            id="recap-email"
            checked={value.email}
            onCheckedChange={(on) => onChange({ email: on === true })}
          />
          <FieldLabel htmlFor="recap-email" className="text-body font-normal">
            {copy.email}
          </FieldLabel>
        </Field>
        <Field orientation="horizontal">
          <Checkbox
            id="recap-whatsapp"
            checked={value.whatsapp}
            onCheckedChange={(on) => onChange({ whatsapp: on === true })}
          />
          <FieldLabel htmlFor="recap-whatsapp" className="text-body font-normal">
            {copy.whatsapp}
          </FieldLabel>
        </Field>
      </div>
      <p className="text-caption text-muted-foreground">
        {copy.reach(num(counts.email), num(counts.whatsapp))}
      </p>
      <Field>
        <FieldLabel htmlFor="recap-send-on">{copy.sendOn}</FieldLabel>
        <div className="flex flex-col gap-2 sm:flex-row">
          <DateField
            id="recap-send-on"
            value={value.sendOn ?? ''}
            min={new Date().toISOString().slice(0, 10)}
            max={value.linkEndsOn}
            placeholder={copy.pickDate}
            clearable
            onChange={(d) => onChange({ sendOn: d || null })}
            className="sm:flex-1"
          />
          <Button variant="outline" onClick={handleTest} disabled={testing}>
            {copy.test}
          </Button>
          <Button onClick={handleAsk} disabled={blocked || checking || sending}>
            {blocked ? copy.sendNone : copy.sendTo(num(groupCount[value.audience]))}
          </Button>
        </div>
      </Field>
      <p className="text-caption text-muted-foreground">
        {blocked && reason ? reason : copy.footnote}
      </p>
      {sentAny ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted px-3 py-2">
          <p className="text-body tabular-nums">
            {copy.status(status.sent, status.queued, status.failed)}
          </p>
          {status.queued > 0 ? (
            <Button variant="outline" size="sm" onClick={() => setStopOpen(true)}>
              {copy.cancel}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={copy.confirmTitle(num(confirm?.customers ?? 0))}
        body={copy.confirmBody(
          channels,
          when,
          giftText ? copy.confirmCode(giftText) : copy.confirmNoCode,
        )}
        confirmLabel={copy.confirm}
        tone="default"
        busy={sending}
        confirmDisabled={!confirm || confirm.customers === 0}
        onConfirm={handleSend}
      />
      <ConfirmDialog
        open={stopOpen}
        onOpenChange={setStopOpen}
        title={copy.cancelTitle}
        body={copy.cancelBody}
        confirmLabel={copy.cancel}
        tone="destructive"
        onConfirm={handleStop}
      />
    </RecapSection>
  )
}

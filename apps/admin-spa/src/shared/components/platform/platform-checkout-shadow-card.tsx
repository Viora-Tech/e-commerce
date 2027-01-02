import {
  agreementPercent,
  type CheckoutShadowRow,
  type CheckoutShadowStep,
  summarizeCheckoutShadow,
} from '@commerce/core/platform'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import { Fragment } from 'react'
import DataCard from '@/components/layout/data-card'
import RelativeTime from '@/components/layout/relative-time'
import StatusChip from '@/components/layout/status-chip'
import type { ChipTone } from '@/components/status/tone'
import type { platformContent } from '@/data/platform'

type PlatformCheckoutShadowCardProps = {
  rows: CheckoutShadowRow[]
  copy: typeof platformContent
}

const COLUMNS = 6

/** Green only when every compared check matched; red below 99%. */
function toneOf(percent: number | null): ChipTone {
  if (percent === null) return 'neutral'
  if (percent >= 100) return 'success'
  return percent >= 99 ? 'attention' : 'danger'
}

/** The step's name: the payment buttons by action, the rest from the copy, else the path. */
function labelOf(s: CheckoutShadowStep, t: (typeof platformContent)['checkoutShadow']): string {
  return s.path.startsWith('pay-plan:')
    ? t.payStep(s.path.slice('pay-plan:'.length))
    : (t.steps[s.path] ?? s.path)
}

/**
 * Platform console → Rust hand-backs → Checkout shadow: per checkout step, how often Rust's answer
 * matched Next's today and over 7 days, the busiest differences and why Rust gave no answer
 * (staff only, read only). Rows come from `platform.checkoutShadow`.
 */
export default function PlatformCheckoutShadowCard({
  rows,
  copy,
}: PlatformCheckoutShadowCardProps) {
  // Render logic
  const t = copy.checkoutShadow
  const steps = summarizeCheckoutShadow(rows)
  return (
    <DataCard title={t.title} subtitle={t.summary} flush>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t.columns.step}</TableHead>
            <TableHead>{t.columns.what}</TableHead>
            <TableHead>{t.columns.today}</TableHead>
            <TableHead>{t.columns.week}</TableHead>
            <TableHead>{t.columns.agree}</TableHead>
            <TableHead>{t.columns.last}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {steps.length === 0 ? (
            <TableRow>
              <TableCell colSpan={COLUMNS} className="py-10 text-center text-muted-foreground">
                {t.empty}
              </TableCell>
            </TableRow>
          ) : (
            steps.map((s) => {
              const percent = agreementPercent(s.week)
              const hasDetail = s.topDiffs.length > 0 || s.noAnswer.length > 0
              return (
                <Fragment key={s.path}>
                  <TableRow>
                    <TableCell className="tabular-nums">{t.stepNumber(s.step)}</TableCell>
                    <TableCell>
                      <div>{labelOf(s, t)}</div>
                      <div className="font-mono text-caption text-muted-foreground">{s.path}</div>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {t.counts(s.today.same, s.today.differs)}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <div>{t.counts(s.week.same, s.week.differs)}</div>
                      <div className="text-caption text-muted-foreground">
                        {t.other(s.week.skipped, s.week.noAnswer)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusChip tone={toneOf(percent)}>
                        {percent === null ? t.notCompared : t.percent(percent)}
                      </StatusChip>
                    </TableCell>
                    <TableCell>
                      {s.lastAt ? <RelativeTime value={s.lastAt} /> : copy.dash}
                    </TableCell>
                  </TableRow>
                  {hasDetail ? (
                    <TableRow>
                      <TableCell colSpan={COLUMNS} className="whitespace-normal bg-muted/40">
                        <ShadowDetail step={s} copy={t} />
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              )
            })
          )}
        </TableBody>
      </Table>
    </DataCard>
  )
}

type ShadowDetailProps = {
  step: CheckoutShadowStep
  copy: (typeof platformContent)['checkoutShadow']
}

/** The busiest differences (field, both sides as logged) and no-answer reasons of one step. */
function ShadowDetail({ step, copy }: ShadowDetailProps) {
  // Render logic
  return (
    <div className="flex flex-col gap-2 text-caption">
      {step.topDiffs.length > 0 ? (
        <div>
          <div className="font-medium">{copy.differences}</div>
          <ul className="mt-1 flex flex-col gap-1">
            {step.topDiffs.map((d) => (
              <li key={`${d.field} ${d.reason}`} className="flex flex-wrap gap-x-2">
                <span className="font-mono">{d.field}</span>
                <span className="break-all text-muted-foreground">{d.reason}</span>
                <span className="tabular-nums">{copy.times(d.week)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {step.noAnswer.length > 0 ? (
        <div>
          <div className="font-medium">{copy.noAnswer}</div>
          <ul className="mt-1 flex flex-col gap-1">
            {step.noAnswer.map((n) => (
              <li key={n.reason} className="flex flex-wrap gap-x-2">
                <span className="break-all text-muted-foreground">{n.reason}</span>
                <span className="tabular-nums">{copy.times(n.week)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

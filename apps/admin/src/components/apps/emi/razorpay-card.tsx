'use client'

import {
  type EmiProviderStatus,
  NO_COST_MONTHS,
  type RazorpayEmiSettings,
  razorpayMonthlyPaise,
} from '@commerce/plugin-emi/offer'
import { cn } from '@commerce/ui/lib/utils'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Switch } from '@commerce/ui/shadcn/switch'
import Link from 'next/link'
import DataCard from '@/components/layout/data-card'
import SettingsRow from '@/components/settings/settings-row'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { formatPaise } from '@/lib/money'
import { routes } from '@/lib/routes'
import ProviderCardHead from './provider-card-head'
import RupeeInput from './rupee-input'

type RazorpayCardProps = {
  status: EmiProviderStatus
  /** Razorpay is one of the providers shown. */
  on: boolean
  onToggle: (on: boolean) => void
  settings: RazorpayEmiSettings
  onChange: (next: RazorpayEmiSettings) => void
  /** The sample order the cost hint is worked out on. */
  samplePaise: number
}

type Kind = 'credit' | 'debit' | 'cardless' | 'payLater'

const KINDS: Kind[] = ['credit', 'debit', 'cardless', 'payLater']

/** A typical card EMI rate, for the cost-to-you hint only (banks charge about 14 to 16% a year). */
const TYPICAL_RATE_PCT = 15

/** The bank interest the merchant pays when a month is No Cost EMI, on the sample order. */
function costOf(pricePaise: number, months: number): number {
  return Math.max(
    0,
    razorpayMonthlyPaise(pricePaise, TYPICAL_RATE_PCT, months) * months - pricePaise,
  )
}

/**
 * Razorpay EMI's card (Figma frame 3): show it or not, which kinds shoppers can use (credit, debit,
 * cardless, pay later), the lowest order amount, and the No Cost EMI months with what they would
 * cost on a sample order. Display only: checkout prices follow the merchant's Razorpay offers.
 */
export default function RazorpayCard({
  status,
  on,
  onToggle,
  settings,
  onChange,
  samplePaise,
}: RazorpayCardProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Helpers
  const set = (next: Partial<RazorpayEmiSettings>) => onChange({ ...settings, ...next })
  const toggleMonth = (months: (typeof NO_COST_MONTHS)[number], ticked: boolean) =>
    set({
      noCostMonths: NO_COST_MONTHS.filter((m) =>
        m === months ? ticked : settings.noCostMonths.includes(m),
      ),
    })

  // Render logic
  const r = copy.razorpay
  const cost = settings.noCostMonths
    .map((m) => r.noCostPart(formatPaise(costOf(samplePaise, m)), m))
    .join(', ')

  return (
    <DataCard bodyClassName="flex flex-col gap-5">
      <ProviderCardHead
        logo="/app-logos/razorpay.svg"
        name={r.name}
        help={r.help}
        status={status}
        action={
          <Switch
            aria-label={copy.provider.showLabel(r.name)}
            checked={on}
            disabled={!on && status === 'not-connected'}
            onCheckedChange={onToggle}
          />
        }
      />
      {status === 'emi-off-at-checkout' ? (
        <p className="text-caption text-muted-foreground">
          {copy.provider.emiOffHelp}{' '}
          <Link href={routes.settings.payments()} className="font-medium underline">
            {copy.provider.openPayments}
          </Link>
        </p>
      ) : null}
      <div className="flex flex-col gap-2 border-t border-hairline pt-5">
        <div className="flex flex-col gap-0.5">
          <span className="text-body font-semibold text-ink-strong">{r.kindsTitle}</span>
          <span className="text-caption text-muted-foreground">{r.kindsHelp}</span>
        </div>
        <div className="flex flex-col divide-y divide-hairline rounded-lg border border-line">
          {KINDS.map((kind) => (
            <div key={kind} className="flex items-center gap-4 px-4 py-3">
              <label htmlFor={`emi-rzp-${kind}`} className="flex min-w-0 flex-1 flex-col">
                <span className="text-body text-ink-strong">{r.kinds[kind].label}</span>
                <span className="text-caption text-muted-foreground">{r.kinds[kind].help}</span>
              </label>
              <Switch
                id={`emi-rzp-${kind}`}
                checked={settings[kind]}
                onCheckedChange={(v) => set({ [kind]: v })}
              />
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col">
        <SettingsRow label={r.minLabel} description={r.minHelp} htmlFor="emi-rzp-min">
          <RupeeInput
            id="emi-rzp-min"
            valuePaise={settings.minOrderPaise}
            onChange={(paise) => set({ minOrderPaise: paise })}
          />
        </SettingsRow>
        <SettingsRow label={r.noCostLabel} description={r.noCostHelp}>
          <div className="flex flex-wrap gap-2">
            {NO_COST_MONTHS.map((m) => {
              const ticked = settings.noCostMonths.includes(m)
              return (
                <label
                  key={m}
                  htmlFor={`emi-nocost-${m}`}
                  className={cn(
                    'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-body',
                    ticked ? 'border-ink-strong' : 'border-line',
                  )}
                >
                  <Checkbox
                    id={`emi-nocost-${m}`}
                    checked={ticked}
                    onCheckedChange={(v) => toggleMonth(m, v === true)}
                  />
                  {r.months(m)}
                </label>
              )
            })}
          </div>
          <p className="rounded-lg bg-muted px-3 py-2 text-caption text-muted-foreground">
            {settings.noCostMonths.length > 0
              ? `${r.noCostCost(formatPaise(samplePaise), cost)} ${r.noCostNote}`
              : r.noCostNone}
          </p>
        </SettingsRow>
      </div>
      <p className="text-caption text-muted-foreground">{r.banksNote}</p>
    </DataCard>
  )
}

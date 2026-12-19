'use client'

import { EXCHANGE_SEND_WHEN, type ReturnPolicy } from '@commerce/core/returns'
import SwitchRow from '@/components/fields/switch-row'
import ChoiceCard from '@/components/layout/choice-card'
import DataCard from '@/components/layout/data-card'
import { aftercareSettingsContent } from '@/data/aftercare-settings'
import { useCopy } from '@/hooks/use-copy'
import WholeNumberField from './whole-number-field'

type ExchangeSettingsCardProps = {
  policy: ReturnPolicy
  onPatch: (p: Partial<ReturnPolicy>) => void
}

const RUPEE = 100
const GROUP = 'flex flex-col gap-4 border-t border-hairline pt-5'

/** Settings → Returns: whether customers can swap an item, for how long, the fee and the hold. */
export default function ExchangeSettingsCard({ policy, onPatch }: ExchangeSettingsCardProps) {
  // Hooks
  const shared = useCopy(aftercareSettingsContent)

  // Helpers
  const patch = (p: Partial<ReturnPolicy['exchange']>) =>
    onPatch({ exchange: { ...policy.exchange, ...p } })

  // Render logic
  const copy = shared.exchange
  const rules = policy.exchange

  return (
    <DataCard
      title={copy.title}
      id="returns-exchanges-card"
      className="h-auto"
      bodyClassName="flex flex-col gap-5"
    >
      <SwitchRow
        id="returns-exchanges"
        label={copy.on}
        description={copy.onHint}
        checked={policy.exchanges}
        onChange={(exchanges) => onPatch({ exchanges })}
      />
      {policy.exchanges ? (
        <>
          <div className={GROUP}>
            <div className="grid items-start gap-4 sm:grid-cols-3 sm:[&_label]:min-h-8 sm:[&_label]:items-end">
              <WholeNumberField
                id="exchange-window"
                label={copy.window}
                value={rules.windowDays}
                min={1}
                max={90}
                suffix={shared.days}
                onChange={(windowDays) => patch({ windowDays })}
              />
              <WholeNumberField
                id="exchange-free"
                label={copy.free}
                value={rules.freePerOrder}
                min={0}
                max={20}
                onChange={(freePerOrder) => patch({ freePerOrder })}
              />
              <WholeNumberField
                id="exchange-fee"
                label={copy.fee}
                value={Math.round(rules.feePaise / RUPEE)}
                min={0}
                max={100_000}
                hint={copy.feeHint}
                onChange={(rupees) => patch({ feePaise: rupees * RUPEE })}
              />
            </div>
            {rules.feePaise > 0 ? (
              <p className="text-caption text-muted-foreground">{copy.feeNote}</p>
            ) : null}
          </div>
          <div className={GROUP}>
            <fieldset className="flex min-w-0 flex-col">
              <legend className="mb-2 text-body font-medium text-ink-strong">{copy.when}</legend>
              <div className="grid gap-2.5 lg:grid-cols-3">
                {EXCHANGE_SEND_WHEN.map((when) => (
                  <ChoiceCard
                    key={when}
                    layout="row"
                    showCheck
                    label={copy.whenOptions[when].label}
                    description={copy.whenOptions[when].hint}
                    selected={rules.sendWhen === when}
                    onSelect={() => patch({ sendWhen: when })}
                  />
                ))}
              </div>
              <p className="mt-2 text-caption text-muted-foreground">{copy.whenHint}</p>
            </fieldset>
            <WholeNumberField
              id="exchange-hold"
              label={copy.hold}
              value={rules.holdDays}
              min={1}
              max={30}
              suffix={shared.days}
              hint={copy.holdHint}
              className="[&_input]:max-w-28"
              onChange={(holdDays) => patch({ holdDays })}
            />
          </div>
        </>
      ) : null}
    </DataCard>
  )
}

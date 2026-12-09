'use client'

import type { EmiProvider, EmiProviderStatus } from '@commerce/plugin-emi/offer'
import { CircleCheck } from '@commerce/ui/icons'
import DataCard from '@/components/layout/data-card'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'

type SetupChecklistProps = {
  providers: { id: EmiProvider; status: EmiProviderStatus }[]
}

type Step = 'razorpay' | 'razorpayEmi' | 'snapmint' | 'cashfree'

/** Each setup step done, from the providers' statuses. */
function stepsOf(providers: SetupChecklistProps['providers']): { step: Step; done: boolean }[] {
  const status = (id: EmiProvider) => providers.find((p) => p.id === id)?.status ?? 'not-connected'
  return [
    { step: 'razorpay', done: status('razorpay') !== 'not-connected' },
    { step: 'razorpayEmi', done: status('razorpay') === 'ready' },
    { step: 'snapmint', done: status('snapmint') === 'ready' },
    { step: 'cashfree', done: status('cashfree') !== 'not-connected' },
  ]
}

/** The Setup card under the preview (Figma frame 3): what is connected and turned on. */
export default function SetupChecklist({ providers }: SetupChecklistProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Render logic
  return (
    <DataCard title={copy.setup.title}>
      <ul className="flex flex-col gap-2">
        {stepsOf(providers).map(({ step, done }) => (
          <li key={step} className="flex items-center gap-2 text-body">
            {done ? (
              <CircleCheck className="size-4 shrink-0 text-success" />
            ) : (
              <span
                aria-hidden="true"
                className="size-4 shrink-0 rounded-full border border-line"
              />
            )}
            <span className={done ? 'text-ink-strong' : 'text-muted-foreground'}>
              {done ? copy.setup[step].done : copy.setup[step].todo}
            </span>
          </li>
        ))}
      </ul>
    </DataCard>
  )
}

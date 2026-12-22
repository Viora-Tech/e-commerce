'use client'

import { CreditCard } from '@commerce/ui/icons'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useEffect, useState } from 'react'
import ConnectFields, { type ConnectFieldSpec } from '@/components/apps/shared/connect-fields'
import type { ModeSwitch } from '@/components/apps/shared/connect-mode-switch'
import LenderConnectGuide from '@/components/apps/shared/lender-connect-guide'
import ProviderConnectPage, {
  type ConnectContext,
  type TestOutcome,
} from '@/components/apps/shared/provider-connect-page'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import { markDetailsSent, readDetailsSent } from '@/components/apps/snapmint/setup-steps'
import GatewayFeeCard from '@/components/payments/gateway-fee-card'
import { velocityAppContent } from '@/data/velocity'
import { useCopy } from '@/hooks/use-copy'
import { useWorkerUrl } from '@/hooks/use-worker-url'
import { api } from '@/lib/api-client'
import { useStorageScope } from '@/lib/storage-scope'
import ConnectSetupCard from './connect-setup-card'
import { velocityKeysFilled, velocitySteps } from './setup-steps'

type Ctx = ConnectContext<TestOutcome>

const PROVIDER_ID = 'velocity' as const

const PLANS = ['pay_in_3', 'pay_in_4', 'pay_in_6'] as const

const emptyValues: FieldValues = {
  merchantId: '',
  apiKey: '',
  apiSecret: '',
  webhookSecret: '',
  emiType: 'pay_in_3',
  minOrderRupees: '',
  maxOrderRupees: '',
  mode: 'test',
}

/** Read-only: Velocity's sessions for an order that cannot exist (the keys are checked). */
const testConnection = (values: FieldValues) =>
  api.payments.testConnection({
    providerId: PROVIDER_ID,
    fields: values,
    mode: values.mode === 'live' ? 'live' : 'test',
  })

/** The Velocity app's Connect tab in the app frame, the same layout as Snapmint's: the setup bar,
 *  Sandbox/Live with the details, the plan and a read-only "Test connection", what Velocity must
 *  set up (the payment updates URL and the webhook secret), and the extra charge (or discount)
 *  shoppers pay for choosing Velocity at checkout, each in its own card. */
export default function ConnectPage() {
  // Hooks
  const workerUrl = useWorkerUrl()
  const { connect: copy } = useCopy(velocityAppContent)
  const storageScope = useStorageScope()
  const [storeId, setStoreId] = useState<string | null>(null)
  /** Both things were emailed to Velocity: only the merchant knows, so they say so. */
  const [sent, setSent] = useState(false)

  useEffect(() => {
    api.store.current().then((s) => setStoreId(s?.id ?? null))
  }, [])

  useEffect(() => setSent(readDetailsSent(storageScope, PROVIDER_ID)), [storageScope])

  // Event handlers
  const handleSent = () => {
    markDetailsSent(storageScope, PROVIDER_ID)
    setSent(true)
  }

  // Helpers
  const renderGuide = ({ values, savedValues, enabled, testStatus, opened, onOpen }: Ctx) => (
    <LenderConnectGuide
      copy={copy}
      done={velocitySteps({
        values,
        savedValues,
        enabled,
        testPassed: testStatus === 'ok',
        opened,
        sent,
      })}
      onOpenSignup={onOpen}
      onSent={handleSent}
    />
  )

  const planControl = (values: FieldValues, setField: Ctx['setField']) => (
    <Select
      items={copy.plans}
      value={values.emiType || 'pay_in_3'}
      onValueChange={(v) => v !== null && setField('emiType', String(v))}
    >
      <SelectTrigger id={`${PROVIDER_ID}-emiType`} size="lg" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PLANS.map((p) => (
          <SelectItem key={p} value={p}>
            {copy.plans[p]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  const renderFields = ({ values, setField }: Ctx) => {
    const specs: ConnectFieldSpec[] = [
      { key: 'merchantId', ...copy.fields.merchantId },
      { key: 'apiKey', ...copy.fields.apiKey },
      { key: 'apiSecret', type: 'password', ...copy.fields.apiSecret },
      { key: 'webhookSecret', type: 'password', ...copy.fields.webhookSecret },
      { key: 'emiType', ...copy.fields.emiType, control: planControl(values, setField) },
      { key: 'minOrderRupees', inputMode: 'numeric', ...copy.fields.minOrderRupees },
      { key: 'maxOrderRupees', inputMode: 'numeric', ...copy.fields.maxOrderRupees },
    ]
    return (
      <ConnectFields providerId={PROVIDER_ID} specs={specs} values={values} onField={setField} />
    )
  }

  const renderExtras = () => null

  // Render logic
  const mode: ModeSwitch = {
    read: (values) => (values.mode === 'live' ? 'live' : 'test'),
    write: (next, setField) => setField('mode', next),
    copy: copy.mode,
    keySets: true,
  }

  return (
    <ProviderConnectPage
      providerId={PROVIDER_ID}
      kind="payments"
      icon={<CreditCard aria-hidden="true" />}
      copy={{ ...copy, saveFailedTitle: copy.saveFailed }}
      emptyValues={emptyValues}
      test={testConnection}
      canTest={velocityKeysFilled}
      mode={mode}
      guide={renderGuide}
      fields={renderFields}
      extras={renderExtras}
      framed
      below={
        <>
          <ConnectSetupCard
            webhookUrl={`${workerUrl}/webhooks/payments/${PROVIDER_ID}/${storeId ?? '<store id>'}`}
          />
          <GatewayFeeCard
            providerId={PROVIDER_ID}
            name={copy.feeName}
            feeLabel={copy.feeLabel}
            intro={copy.feeIntro}
          />
        </>
      }
    />
  )
}

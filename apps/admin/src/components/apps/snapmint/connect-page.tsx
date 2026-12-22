'use client'

import { CreditCard } from '@commerce/ui/icons'
import { useEffect, useState } from 'react'
import ConnectFields, { type ConnectFieldSpec } from '@/components/apps/shared/connect-fields'
import type { ModeSwitch } from '@/components/apps/shared/connect-mode-switch'
import LenderConnectGuide from '@/components/apps/shared/lender-connect-guide'
import ProviderConnectPage, {
  type ConnectContext,
  type TestOutcome,
} from '@/components/apps/shared/provider-connect-page'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import GatewayFeeCard from '@/components/payments/gateway-fee-card'
import { snapmintAppContent } from '@/data/snapmint'
import { useCopy } from '@/hooks/use-copy'
import { useWorkerUrl } from '@/hooks/use-worker-url'
import { api } from '@/lib/api-client'
import { useStorageScope } from '@/lib/storage-scope'
import ConnectSetupCard from './connect-setup-card'
import { keysFilled, markDetailsSent, readDetailsSent, snapmintSteps } from './setup-steps'

type Ctx = ConnectContext<TestOutcome>

const PROVIDER_ID = 'snapmint' as const

const emptyValues: FieldValues = {
  merchantId: '',
  merchantKey: '',
  merchantToken: '',
  mode: 'test',
}

/** Read-only: Snapmint's order status for an order that cannot exist (the token is checked). */
const testConnection = (values: FieldValues) =>
  api.payments.testConnection({
    providerId: PROVIDER_ID,
    fields: values,
    mode: values.mode === 'live' ? 'live' : 'test',
  })

/** The Snapmint app's Connect tab, in the app frame like Loyalty (8 Dec 2026): the setup bar,
 *  Sandbox/Live with the details and a read-only "Test connection", what Snapmint must set up
 *  (the payment updates URL, our server IPs), and the extra charge (or discount) shoppers pay
 *  for choosing Snapmint at checkout, each in its own card. */
export default function ConnectPage() {
  // Hooks
  const workerUrl = useWorkerUrl()
  const { connect: copy } = useCopy(snapmintAppContent)
  const storageScope = useStorageScope()
  const [storeId, setStoreId] = useState<string | null>(null)
  /** Both things were emailed to Snapmint: only the merchant knows, so they say so. */
  const [sent, setSent] = useState(false)

  useEffect(() => {
    api.store.current().then((s) => setStoreId(s?.id ?? null))
  }, [])

  useEffect(() => setSent(readDetailsSent(storageScope)), [storageScope])

  // Event handlers
  const handleSent = () => {
    markDetailsSent(storageScope)
    setSent(true)
  }

  // Helpers
  const renderGuide = ({ values, savedValues, enabled, testStatus, opened, onOpen }: Ctx) => (
    <LenderConnectGuide
      copy={copy}
      done={snapmintSteps({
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

  const renderFields = ({ values, setField }: Ctx) => (
    <ConnectFields providerId={PROVIDER_ID} specs={fieldSpecs} values={values} onField={setField} />
  )

  const renderExtras = () => null

  // Render logic
  const fieldSpecs: ConnectFieldSpec[] = [
    { key: 'merchantId', inputMode: 'numeric', ...copy.fields.merchantId },
    { key: 'merchantKey', type: 'password', ...copy.fields.merchantKey },
    { key: 'merchantToken', type: 'password', ...copy.fields.merchantToken },
  ]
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
      canTest={keysFilled}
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

'use client'

import { Truck } from '@commerce/ui/icons'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import ConnectFields, { type ConnectFieldSpec } from '@/components/apps/shared/connect-fields'
import CourierAdvancedFields from '@/components/apps/shared/courier-advanced-fields'
import CourierConnectAside from '@/components/apps/shared/courier-connect-aside'
import CourierConnectGuide from '@/components/apps/shared/courier-connect-guide'
import ProviderConnectPage, {
  type ConnectContext,
} from '@/components/apps/shared/provider-connect-page'
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import { courierConnectContent } from '@/data/courier-apps'
import { shipwayAppContent } from '@/data/shipway'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'

type TestResult = Awaited<ReturnType<typeof api.store.testShipwayConnection>>
type Ctx = ConnectContext<TestResult>
const PROVIDER_ID = 'shipway'

const emptyValues: FieldValues = {
  email: '',
  licenseKey: '',
  warehouseId: '',
  returnWarehouseId: '',
  originPincode: '',
  baseUrl: '',
  webhookSecret: '',
}

const testConnection = (values: FieldValues) => api.store.testShipwayConnection({ fields: values })

/** The Shipway warehouses the last passing test loaded (`name` is the warehouse id). */
const warehousesOf = (passed: TestResult | null) =>
  passed?.ok ? (passed.pickupLocations ?? []) : []

const filled = (v: string | undefined) => (v ?? '').trim().length > 0

const renderAside = (ctx: Ctx) => (
  <CourierConnectAside providerId={PROVIDER_ID} ctx={ctx} pickupKey="warehouseId" />
)

/** `/apps/shipway/connect`: the 3-step guide, email + License Key, the pickup warehouse (a
 *  list once "Test connection" passed), and the base URL and webhook token under Advanced. */
export default function ConnectPage() {
  // Hooks
  const { connect: copy } = useCopy(shipwayAppContent)
  const saveCopy = useCopy(courierConnectContent)

  // Helpers
  const passedMessage = (message: string | undefined, passed: TestResult | null) =>
    warehousesOf(passed).length > 0 ? `${message} ${copy.warehousesFetched}` : message

  const renderGuide = ({ values, opened, onOpen }: Ctx) => {
    const step2Done = filled(values.email) && filled(values.licenseKey)
    return (
      <CourierConnectGuide
        copy={copy}
        openedDashboard={opened}
        onOpenDashboard={onOpen}
        step2Done={step2Done}
        step3Done={
          step2Done &&
          /^\d+$/.test((values.warehouseId ?? '').trim()) &&
          /^\d{6}$/.test((values.originPincode ?? '').trim())
        }
      />
    )
  }

  const renderFields = ({ values, setField, lastPassed }: Ctx) => {
    const warehouses = warehousesOf(lastPassed)
    const specs: ConnectFieldSpec[] = [
      { key: 'email', type: 'email', ...copy.fields.email },
      { key: 'licenseKey', type: 'password', ...copy.fields.licenseKey },
      {
        key: 'warehouseId',
        label: copy.fields.warehouseId.label,
        help:
          warehouses.length > 0
            ? copy.fields.warehouseId.helpWithLocations
            : copy.fields.warehouseId.help,
        inputMode: 'numeric',
        control:
          warehouses.length > 0 ? (
            <Select
              value={values.warehouseId}
              onValueChange={(v) => setField('warehouseId', v ?? '')}
            >
              <SelectTrigger id="shipway-warehouseId" size="lg" className="w-full">
                <SelectValue placeholder={copy.fields.warehouseId.label} />
              </SelectTrigger>
              <SelectContent>
                {warehouses.map((w) => (
                  <SelectItem key={w.name} value={w.name}>
                    {w.city ? `${w.city} (${w.name})` : w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : undefined,
      },
      { key: 'returnWarehouseId', inputMode: 'numeric', ...copy.fields.returnWarehouseId },
      { key: 'originPincode', inputMode: 'numeric', pincode: true, ...copy.fields.originPincode },
    ]
    return (
      <ConnectFields providerId={PROVIDER_ID} specs={specs} values={values} onField={setField} />
    )
  }

  const renderExtras = ({ values, setField, advancedOpen, onAdvancedOpenChange }: Ctx) => (
    <CourierAdvancedFields
      providerId={PROVIDER_ID}
      copy={copy.advanced}
      baseUrl={values.baseUrl ?? ''}
      webhookSecret={values.webhookSecret ?? ''}
      onField={setField}
      open={advancedOpen}
      onOpenChange={onAdvancedOpenChange}
      urlSuffix="?token=<webhook token>"
    />
  )

  return (
    <ProviderConnectPage
      providerId={PROVIDER_ID}
      kind="shipping"
      icon={<Truck aria-hidden="true" />}
      copy={{ ...copy, ...saveCopy }}
      emptyValues={emptyValues}
      test={testConnection}
      waitForListing
      passedMessage={passedMessage}
      guide={renderGuide}
      fields={renderFields}
      extras={renderExtras}
      aside={renderAside}
    />
  )
}

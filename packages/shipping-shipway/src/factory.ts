import {
  courierBaseUrlProblem,
  isValidPincode,
  type ProviderField,
  type ShippingProviderFactory,
} from '@commerce/shipping'
import { SHIPWAY_CAPABILITIES } from './client'
import { type ShipwayConfig, ShipwayProvider } from './shipway'

/** What the merchant fills on the Connect page, and how it is checked before it is saved. */
const fields: ProviderField[] = [
  {
    key: 'email',
    label: 'Shipway email',
    required: true,
    help: 'The email you sign in to Shipway with.',
  },
  {
    key: 'licenseKey',
    label: 'License Key',
    secret: true,
    required: true,
    help: 'Shipway > Profile > Manage profile.',
  },
  {
    key: 'warehouseId',
    label: 'Pickup warehouse ID',
    required: true,
    help: 'Test connection lists your Shipway warehouses.',
  },
  {
    key: 'returnWarehouseId',
    label: 'Return warehouse ID',
    help: 'Where RTOs and returns go. Blank: the pickup warehouse.',
  },
  { key: 'originPincode', label: 'Origin PIN code', required: true },
  {
    key: 'returnReasonId',
    label: 'Return reason ID',
    help: 'Sent on return pickups. Blank: Shipway’s "Others" reason.',
  },
  {
    key: 'webhookSecret',
    label: 'Webhook token',
    secret: true,
    help: 'Any long random text. Put the same text after token= in the webhook URL you paste into Shipway.',
  },
  { key: 'baseUrl', label: 'API base URL', help: 'Leave blank.' },
]

const digits = (v: string | undefined) => /^\d+$/.test(v?.trim() ?? '')

export const shipwayFactory: ShippingProviderFactory<ShipwayConfig> = {
  id: 'shipway',
  label: 'Shipway',
  fields,
  capabilities: SHIPWAY_CAPABILITIES,
  validateConfig(raw) {
    const r = (raw ?? {}) as Record<string, string | undefined>
    const errors: string[] = []
    if (!/^\S+@\S+\.\S+$/.test(r.email?.trim() ?? ''))
      errors.push('a valid Shipway email is required')
    if (!r.licenseKey?.trim()) errors.push('License Key is required')
    if (!digits(r.warehouseId)) errors.push('pickup warehouse ID must be a number')
    if (r.returnWarehouseId?.trim() && !digits(r.returnWarehouseId)) {
      errors.push('return warehouse ID must be a number')
    }
    if (r.returnReasonId?.trim() && !digits(r.returnReasonId)) {
      errors.push('return reason ID must be a number')
    }
    if (!isValidPincode(r.originPincode?.trim())) errors.push('origin PIN code must be 6 digits')
    const baseUrlProblem = courierBaseUrlProblem(r.baseUrl, ['shipway.com'])
    if (baseUrlProblem) errors.push(baseUrlProblem)
    if (errors.length) return { ok: false, errors }
    return {
      ok: true,
      config: {
        email: (r.email as string).trim(),
        licenseKey: (r.licenseKey as string).trim(),
        warehouseId: (r.warehouseId as string).trim(),
        returnWarehouseId: r.returnWarehouseId?.trim() || undefined,
        originPincode: (r.originPincode as string).trim(),
        returnReasonId: r.returnReasonId?.trim() || undefined,
        webhookSecret: r.webhookSecret?.trim() || undefined,
        baseUrl: r.baseUrl?.trim() || undefined,
      },
    }
  },
  create: (config) => new ShipwayProvider(config),
}

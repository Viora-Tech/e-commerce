/**
 * The Delhivery connector's Connect form (fields) and the factory that checks a store's saved
 * settings and builds the adapter (delhivery.ts) from them.
 */

import {
  courierBaseUrlProblem,
  isValidPincode,
  type ProviderField,
  type ShippingProviderFactory,
} from '@commerce/shipping'
import { DELHIVERY_CAPABILITIES, DELHIVERY_STAGING_URL } from './client'
import { type DelhiveryConfig, DelhiveryProvider } from './delhivery'

const fields: ProviderField[] = [
  { key: 'apiToken', label: 'API token', secret: true, required: true },
  {
    key: 'clientName',
    label: 'Client name',
    required: true,
    help: 'As shown on the Delhivery dashboard.',
  },
  {
    key: 'pickupLocationName',
    label: 'Pickup location name',
    required: true,
    help: 'The registered warehouse name, spelled exactly as on the dashboard.',
  },
  { key: 'originPincode', label: 'Origin PIN code', required: true },
  {
    key: 'baseUrl',
    label: 'API base URL',
    help: `Leave blank for production. Staging: ${DELHIVERY_STAGING_URL}`,
  },
  {
    key: 'expressMode',
    label: 'Quote Express transit times',
    type: 'boolean',
    help: 'Off quotes Surface, the slower and safer promise.',
  },
  {
    key: 'webhookSecret',
    label: 'Webhook shared secret',
    secret: true,
    help:
      'Required for automatic tracking updates via webhook (a webhook call without it is refused). ' +
      'Paste the same value into the extra header field when you register the tracking ' +
      'webhook in the Delhivery Merchant Portal (API → Webhooks), so we can tell a genuine call from a stray one.',
  },
]

export const delhiveryFactory: ShippingProviderFactory<DelhiveryConfig> = {
  id: 'delhivery',
  label: 'Delhivery',
  fields,
  capabilities: DELHIVERY_CAPABILITIES,
  validateConfig(raw) {
    const r = (raw ?? {}) as Record<string, string | undefined>
    const errors: string[] = []
    if (!r.apiToken?.trim()) errors.push('API token is required')
    if (!r.clientName?.trim()) errors.push('client name is required')
    if (!r.pickupLocationName?.trim()) errors.push('pickup location name is required')
    if (!isValidPincode(r.originPincode?.trim())) errors.push('origin PIN code must be 6 digits')
    const baseUrlProblem = courierBaseUrlProblem(r.baseUrl, ['delhivery.com'])
    if (baseUrlProblem) errors.push(baseUrlProblem)
    if (errors.length) return { ok: false, errors }
    return {
      ok: true,
      config: {
        apiToken: (r.apiToken as string).trim(),
        clientName: (r.clientName as string).trim(),
        pickupLocationName: (r.pickupLocationName as string).trim(),
        originPincode: (r.originPincode as string).trim(),
        baseUrl: r.baseUrl?.trim() || undefined,
        mode: r.expressMode === 'true' ? 'E' : 'S',
        webhookSecret: r.webhookSecret?.trim() || undefined,
      },
    }
  },
  create: (config) => new DelhiveryProvider(config),
}

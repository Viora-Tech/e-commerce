import { describe, expect, it } from 'vitest'
import type { AppSummary } from '@/lib/app-summary'
import { filterStoreApps, storeApps, storeCategories, storeSections } from './app-store'

const base: Omit<AppSummary, 'id' | 'name' | 'kind' | 'category' | 'company'> = {
  version: '1.0.0',
  description: null,
  builtIn: false,
  tested: true,
  billing: { state: 'free' },
  installed: false,
  connected: false,
  switchedOff: false,
  provides: { payments: [], shipping: [], notifications: [], storage: [] },
  admin: { icon: null, pages: [] },
  hooks: [],
  productFields: [],
  credits: [],
  access: { resources: [], summary: null, shares: [] },
  status: null,
  problem: null,
  installedAt: null,
  installedBy: null,
  lastActivity: null,
  lastActivityAt: null,
  connectsIn: null,
  canDisconnect: false,
}

const app = (
  patch: Partial<AppSummary> & Pick<AppSummary, 'id' | 'name' | 'kind' | 'category'>,
): AppSummary => ({ ...base, company: null, ...patch })

const list = [
  app({ id: 'core', name: 'Core', kind: 'builtin', category: null, builtIn: true }),
  app({ id: 'delhivery', name: 'Delhivery', kind: 'connection', category: 'shipping' }),
  app({ id: 'dtdc', name: 'DTDC', kind: 'connection', category: 'shipping' }),
  app({ id: 'razorpay', name: 'Razorpay', kind: 'connection', category: 'payments' }),
  app({ id: 'gst', name: 'GST invoices', kind: 'builtin', category: 'invoicing' }),
  app({
    id: 'forms',
    name: 'Forms',
    kind: 'builtin',
    category: 'marketing',
    installed: true,
    description: 'Contact forms',
  }),
]

describe('storeApps', () => {
  it('drops the always-on core plugin and lists installed apps last', () => {
    const apps = storeApps(list, [])
    expect(apps.map((a) => a.id)).not.toContain('core')
    expect(apps.at(-1)?.id).toBe('forms')
  })

  it('falls back to the description when the catalogue has no tagline', () => {
    expect(storeApps(list, []).find((a) => a.id === 'forms')?.tagline).toBe('Contact forms')
  })
})

describe('storeSections', () => {
  it('picks the first app to install from the first three categories, each app once', () => {
    const { top, more, ours } = storeSections(storeApps(list, []))
    expect(top.map((a) => a.id)).toEqual(['delhivery', 'razorpay', 'gst'])
    expect(more.map((a) => a.id)).toEqual(['dtdc'])
    expect(ours.map((a) => a.id)).toEqual(['forms'])
  })
})

describe('filterStoreApps', () => {
  it('filters by category and by words', () => {
    const apps = storeApps(list, [])
    expect(filterStoreApps(apps, '', 'shipping').map((a) => a.id)).toEqual(['delhivery', 'dtdc'])
    expect(filterStoreApps(apps, 'razor', null).map((a) => a.id)).toEqual(['razorpay'])
    expect(storeCategories(apps)).toEqual(['shipping', 'payments', 'invoicing', 'marketing'])
  })
})

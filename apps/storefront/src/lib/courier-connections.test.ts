import { beforeEach, describe, expect, it, vi } from 'vitest'

const core = vi.hoisted(() => ({
  activeDeliveryConfig: vi.fn(),
  resolveShippingProviders: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@commerce/config', () => ({ loadEnv: () => ({ SETTINGS_SECRET: 's' }) }))
vi.mock('@commerce/core', () => core)
vi.mock('@commerce/core/registries', () => ({ registriesForStore: async () => ({}) }))
vi.mock('@commerce/db', () => ({
  withStore: (_db: unknown, _id: string, fn: (tx: unknown) => unknown) => fn({}),
}))
vi.mock('@commerce/observability/logging', () => ({ logger: { warn: vi.fn() } }))
vi.mock('./db', () => ({ db: () => ({}) }))
vi.mock('./shipping', () => ({ loadShippingSettings: async () => ({}) }))

const { openCheckoutCouriers } = await import('./courier-connections')

const courier = (over: Record<string, unknown> = {}) => ({ openConnections: vi.fn(), ...over })

beforeEach(() => vi.clearAllMocks())

describe('openCheckoutCouriers', () => {
  it('opens the connections of couriers that quote in India', async () => {
    const delhivery = courier()
    const dhl = courier({ coverage: 'international' })
    core.activeDeliveryConfig.mockResolvedValue({})
    core.resolveShippingProviders.mockReturnValue({ providers: [delhivery, dhl, {}] })
    await openCheckoutCouriers('s1')
    expect(delhivery.openConnections).toHaveBeenCalledOnce()
    expect(dhl.openConnections).not.toHaveBeenCalled()
  })

  it('does nothing without the Delivery options app, and never throws', async () => {
    core.activeDeliveryConfig.mockResolvedValue(null)
    await openCheckoutCouriers('s1')
    expect(core.resolveShippingProviders).not.toHaveBeenCalled()
    core.activeDeliveryConfig.mockRejectedValue(new Error('db'))
    await expect(openCheckoutCouriers('s1')).resolves.toBeUndefined()
  })
})

import { fakeShippingFactory, ShippingRegistry } from '@commerce/shipping'
import { describe, expect, it } from 'vitest'
import {
  activeCourierIds,
  courierOffImpact,
  type SwitchCourier,
  withCourierActive,
} from './courier-active'
import {
  activeProviderById,
  activeShippingProviders,
  connectedProviderById,
  connectedShippingProviders,
  domesticShippingProvider,
  parseShippingSettings,
  primaryShippingProvider,
  toShippingPolicy,
} from './settings'

const SECRET = 'courier-active-secret'

const courier = (id: string) => ({
  ...fakeShippingFactory,
  id,
  label: id,
  create: () => Object.assign(fakeShippingFactory.create({} as never), { id, label: id }),
})
const registry = new ShippingRegistry()
  .register(courier('delhivery'))
  .register(courier('rapidshyp'))

const both = parseShippingSettings({
  enabled: ['delhivery', 'rapidshyp'],
  providers: { delhivery: { apiToken: 'kept' } },
})
const ids = (r: { providers: { id: string }[] }) => r.providers.map((p) => p.id)

describe('a switched off courier', () => {
  const off = withCourierActive(both, 'delhivery', false)

  it('keeps its login and place, and is left out of new work only', () => {
    expect(off.enabled).toEqual(['delhivery', 'rapidshyp'])
    expect(off.providers).toEqual(both.providers)
    expect(activeCourierIds(off)).toEqual(['rapidshyp'])

    // New work.
    expect(ids(activeShippingProviders(registry, off, SECRET))).toEqual(['rapidshyp'])
    expect(activeProviderById(registry, off, SECRET, 'delhivery')).toBeNull()
    expect(primaryShippingProvider(registry, off, SECRET)?.id).toBe('rapidshyp')
    expect(domesticShippingProvider(registry, off, SECRET)?.id).toBe('rapidshyp')

    // Parcels already booked.
    expect(ids(connectedShippingProviders(registry, off, SECRET))).toEqual([
      'delhivery',
      'rapidshyp',
    ])
    expect(connectedProviderById(registry, off, SECRET, 'delhivery')?.id).toBe('delhivery')
  })

  it('is told to the delivery engine, and comes back first when switched on', () => {
    expect(toShippingPolicy(off).couriersOff).toEqual(['delhivery'])
    expect(toShippingPolicy(both)).not.toHaveProperty('couriersOff')
    const on = withCourierActive(off, 'delhivery', true)
    expect(primaryShippingProvider(registry, on, SECRET)?.id).toBe('delhivery')
  })

  it('every courier off: no new work at all', () => {
    const none = withCourierActive(off, 'rapidshyp', false)
    expect(primaryShippingProvider(registry, none, SECRET)).toBeNull()
    expect(ids(connectedShippingProviders(registry, none, SECRET))).toHaveLength(2)
  })
})

describe('courierOffImpact', () => {
  const delhivery: SwitchCourier = { id: 'delhivery', active: true, cod: true }
  const rapidshyp: SwitchCourier = { id: 'rapidshyp', active: true, cod: true }
  const shipglobal: SwitchCourier = { id: 'shipglobal', active: true, cod: false }
  const route = (carrier: string, channel: string) => ({ carrier, channel, speed: 'any' as const })
  const facts = {
    couriers: [delhivery, rapidshyp, shipglobal],
    routes: [
      { name: 'Glass pads', selectors: [route('delhivery', 'direct')] },
      { name: 'Mice', selectors: [route('delhivery', 'any')] },
    ],
    rates: [{ name: 'Standard abroad', courierAppId: 'shipglobal' }],
    courierRule: { mode: 'preferred' as const, providerId: 'delhivery' },
  }

  it('names the rules only it can serve and the booking rule', () => {
    expect(courierOffImpact('delhivery', facts)).toEqual({
      last: false,
      onlyCod: false,
      // RapidShyp resells Delhivery, so "Mice" still has a courier.
      rules: ['Glass pads'],
      rates: [],
      bookingRule: true,
    })
  })

  it('the only one for cash on delivery, and rates it prices', () => {
    const rest = { ...facts, couriers: [delhivery, { ...rapidshyp, active: false }, shipglobal] }
    expect(courierOffImpact('delhivery', rest)).toMatchObject({
      last: false,
      onlyCod: true,
      rules: ['Glass pads', 'Mice'],
    })
    expect(courierOffImpact('shipglobal', rest)).toMatchObject({
      onlyCod: false,
      rates: ['Standard abroad'],
    })
  })

  it('the last active courier', () => {
    expect(courierOffImpact('delhivery', { ...facts, couriers: [delhivery] }).last).toBe(true)
  })
})

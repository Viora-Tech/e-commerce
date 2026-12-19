import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ rollouts: 0, growthbook: false }))

vi.mock('./rollout-ab', () => ({
  runningAbTests: async () => Array.from({ length: state.rollouts }, (_, i) => ({ id: `r${i}` })),
}))
vi.mock('./experiments', () => ({ experimentsEnabled: async () => state.growthbook }))

import { syncAbMarker } from './ab-marker'
import { AB_COOKIE, testVisitorId } from './visitor-cookie'

const VID = '0b6f6a4e-2d1c-4c8a-9a51-3f1f3c1f2e10'

/** The part of Next's cookie jar `syncAbMarker` uses. */
function jar(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  const set = vi.fn((name: string, value: string, _options?: object) => values.set(name, value))
  const del = vi.fn((name: string) => values.delete(name))
  const api = {
    get: (name: string) => (values.has(name) ? { name, value: values.get(name) } : undefined),
    set,
    delete: del,
  }
  return { api: api as unknown as Parameters<typeof syncAbMarker>[0], values, set, del }
}

beforeEach(() => {
  state.rollouts = 0
  state.growthbook = false
})

describe('testVisitorId', () => {
  it('gives tests the visitor id only with the marker', () => {
    expect(testVisitorId(VID, '1')).toBe(VID)
    expect(testVisitorId(VID, undefined)).toBeNull()
    expect(testVisitorId(VID, '0')).toBeNull()
    expect(testVisitorId('not-an-id', '1')).toBeNull()
  })
})

describe('syncAbMarker', () => {
  it('sets the marker while an A/B rollout runs and analytics is allowed', async () => {
    state.rollouts = 1
    const j = jar()
    await syncAbMarker(j.api, 'store', true, true)
    expect(j.values.get(AB_COOKIE)).toBe('1')
    expect(j.set.mock.calls[0]?.[2]).toMatchObject({ httpOnly: true, path: '/', secure: true })
  })

  it('sets it for a store with GrowthBook set up', async () => {
    state.growthbook = true
    const j = jar()
    await syncAbMarker(j.api, 'store', true, false)
    expect(j.values.get(AB_COOKIE)).toBe('1')
  })

  it('never sets it without analytics consent, and removes one already there', async () => {
    state.rollouts = 1
    const j = jar({ [AB_COOKIE]: '1' })
    await syncAbMarker(j.api, 'store', false, true)
    expect(j.values.has(AB_COOKIE)).toBe(false)
  })

  it('removes it once nothing runs, and writes nothing when there was none', async () => {
    const had = jar({ [AB_COOKIE]: '1' })
    await syncAbMarker(had.api, 'store', true, true)
    expect(had.values.has(AB_COOKIE)).toBe(false)
    const none = jar()
    await syncAbMarker(none.api, 'store', true, true)
    expect(none.set).not.toHaveBeenCalled()
    expect(none.del).not.toHaveBeenCalled()
  })
})

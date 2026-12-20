import { describe, expect, it } from 'vitest'
import { contractInternalPath, withoutContractToken } from './contract-routing'
import { routeForStore } from './routing'

const TOKEN = 'Ab3_-'.padEnd(43, 'x')

describe('contract links', () => {
  it('leaves every other /contract path to the store, as before', () => {
    for (const path of [
      '/contract',
      '/contract/short',
      `/contract/${TOKEN}x`,
      `/contract/${TOKEN}/other`,
      `/pages/contract/${TOKEN}`,
    ]) {
      expect(contractInternalPath('store-a', path)).toBeNull()
      expect(routeForStore('store-a', path)).toMatchObject({ path: `/-s/store-a${path}` })
    }
  })

  it('keeps the token out of the logs', () => {
    expect(withoutContractToken(`/contract/${TOKEN}/pdf?x=1`)).toBe('/contract/…/pdf?x=1')
    expect(withoutContractToken(`/-k/store-a/${TOKEN}`)).toBe('/-k/store-a/…')
    expect(withoutContractToken('/products/mouse')).toBe('/products/mouse')
  })
})

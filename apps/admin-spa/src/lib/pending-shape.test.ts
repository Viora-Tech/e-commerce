import { describe, expect, it } from 'vitest'
import { pendingShape } from './pending-shape'

describe('pendingShape', () => {
  it('draws Home for the root', () => {
    expect(pendingShape('/')).toEqual({ kind: 'dashboard' })
  })

  it('draws a table for list pages, with or without a trailing slash', () => {
    for (const path of ['/orders', '/products/', '/customers', '/orders/drafts', '/apps']) {
      expect(pendingShape(path)).toEqual({ kind: 'list' })
    }
  })

  it('draws the order frame for an order or a return, columns for a draft', () => {
    expect(pendingShape('/orders/1042')).toEqual({ kind: 'detail', frame: 'order' })
    expect(pendingShape('/orders/returns/r1')).toEqual({ kind: 'detail', frame: 'order' })
    expect(pendingShape('/orders/drafts/new')).toEqual({ kind: 'detail', frame: 'columns' })
  })

  it('draws cards for records and their deeper forms', () => {
    expect(pendingShape('/products/new')).toEqual({ kind: 'detail', frame: 'detail' })
    expect(pendingShape('/customers/c8f2')).toEqual({ kind: 'detail', frame: 'detail' })
    expect(pendingShape('/products/p1/variants/v2')).toEqual({ kind: 'detail', frame: 'detail' })
  })

  it('draws a plain section for settings, account and non-record pages under a list', () => {
    for (const path of [
      '/settings/payments',
      '/account',
      '/orders/shipments/pickups',
      '/customers/bulk-edit',
      '/apps/inbox',
      '/analytics',
    ]) {
      expect(pendingShape(path)).toEqual({ kind: 'section' })
    }
  })
})

import { describe, expect, it } from 'vitest'
import {
  apiTokenRefusal,
  areaOf,
  classifyAction,
  exclusionReason,
  humanName,
  isReadPath,
  kindForInput,
  procedureAt,
  routerProcedures,
} from '../src/mcp/action-catalogue'
import { appRouter } from '../src/routers/_app'

/*
 * Which admin procedures MCP clients may reach, and how each is treated (read / write /
 * sensitive / excluded). A new router namespace must be given an area or excluded here.
 */

describe('MCP action catalogue', () => {
  it('reads by verb, writes by default, and the explicit tables win', () => {
    expect(classifyAction('orders.list')).toBe('read')
    expect(classifyAction('orders.linePeek')).toBe('read') // #1908
    expect(classifyAction('dashboard.todos')).toBe('read') // #1909
    expect(classifyAction('dashboard.cards')).toBe('read') // #1909
    expect(classifyAction('analytics.checkoutDropOff')).toBe('read') // #1912
    expect(classifyAction('shipments.productRecharges')).toBe('read') // #1914
    expect(isReadPath('analytics.checkoutDropOff')).toBe(true)
    expect(isReadPath('shipments.productRecharges')).toBe(true)
    expect(classifyAction('metaobjects.variantMetafields')).toBe('read') // #1918
    expect(isReadPath('metaobjects.variantMetafields')).toBe(true)
    expect(classifyAction('customerPrivacy.request')).toBe('read') // #1921
    expect(isReadPath('customerPrivacy.request')).toBe(true)
    expect(classifyAction('themes.lastSaved')).toBe('read') // #1921
    expect(isReadPath('themes.lastSaved')).toBe(true)
    expect(classifyAction('orders.sessions')).toBe('read') // #1922
    expect(isReadPath('orders.sessions')).toBe(true)
    expect(classifyAction('orders.sameBoxChoices')).toBe('read') // #1922
    expect(isReadPath('orders.sameBoxChoices')).toBe(true)
    expect(classifyAction('orders.replacementCandidates')).toBe('read') // #1922
    expect(isReadPath('orders.replacementCandidates')).toBe(true)
    expect(classifyAction('orders.checkoutDropOff')).toBe('read') // #1922
    expect(isReadPath('orders.checkoutDropOff')).toBe(true)
    expect(classifyAction('shipments.courierOverview')).toBe('read') // #1922
    expect(isReadPath('shipments.courierOverview')).toBe(true)
    expect(classifyAction('shipments.courierPickupPlaces')).toBe('read') // #1922
    expect(isReadPath('shipments.courierPickupPlaces')).toBe(true)
    expect(classifyAction('shipments.weightDisputes')).toBe('read') // #1922
    expect(isReadPath('shipments.weightDisputes')).toBe(true)
    expect(classifyAction('orders.draftMarket')).toBe('read') // #1922
    expect(isReadPath('orders.draftMarket')).toBe(true)
    expect(classifyAction('analytics.checkoutDropOff')).toBe('read') // #1922
    expect(isReadPath('analytics.checkoutDropOff')).toBe(true)
    expect(classifyAction('analytics.targets.suggestions')).toBe('read') // #1922
    expect(isReadPath('analytics.targets.suggestions')).toBe(true)
    expect(classifyAction('dashboard.setTodos')).toBe('write')
    expect(classifyAction('store.getGeneral')).toBe('read')
    expect(classifyAction('shipments.quote')).toBe('read')
    expect(classifyAction('shipments.label')).toBe('read')
    expect(classifyAction('payments.setup')).toBe('read')
    expect(classifyAction('staff.members')).toBe('read')
    expect(classifyAction('orders.fulfil')).toBe('write')
    expect(classifyAction('products.save')).toBe('write')
    expect(classifyAction('products.somethingNew')).toBe('write')
    // "getaway" is not "get" + a word.
    expect(classifyAction('products.getaway')).toBe('write')
  })

  it('never holds back a calculation or a connection test for approval (#1525)', () => {
    // Gated by a write permission (the draft editor's own), but they only work out an answer.
    for (const path of [
      'orders.estimateDraftGst',
      'orders.checkDraftDiscount',
      'store.estimateDelivery',
      'payments.testConnection',
      'store.testDecentroConnection',
      'store.testDelhiveryConnection',
      'store.testStorageConnection',
      'chatwoot.settings.test',
      'growthbook.settings.test',
      'umami.settings.test',
      'meilisearch.test',
      'shopifyImport.testConnection',
    ]) {
      expect(isReadPath(path), path).toBe(true)
      expect(procedureAt(appRouter, path), path).toBeTruthy()
    }
    // A test that does something outside the store still waits: it sends or makes a link.
    expect(isReadPath('marketing.campaigns.testSend')).toBe(false)
    expect(isReadPath('payments.testOrderLink')).toBe(false)
    expect(isReadPath('orders.saveDraft')).toBe(false)
  })

  it('marks refunds, cancellations, deletes, keys, people, billing, domains and MCP settings sensitive', () => {
    for (const path of [
      'orders.refund',
      'returns.refund',
      'returns.storeCredit',
      'orders.cancelShipment',
      'purchaseOrders.cancel',
      'discounts.delete',
      'customers.deleteAddress',
      'purchaseCharges.remove',
      'customerPrivacy.anonymise',
      'apps.uninstall',
      'payments.connect',
      'payments.saveMethods',
      'store.updatePayments',
      'staff.invite',
      'staff.saveRole',
      'billing.choose',
      'domains.connect',
      'storeData.deleteStore',
      'apiAccess.saveSettings',
      'giftCards.adjust',
    ])
      expect([path, classifyAction(path)]).toEqual([path, 'sensitive'])
  })

  it('turns some writes sensitive for their input', () => {
    expect(kindForInput('orders.setStatus', { id: 'x', status: 'fulfilled' })).toBe('write')
    expect(kindForInput('orders.setStatus', { id: 'x', status: 'cancelled' })).toBe('sensitive')
    expect(kindForInput('products.bulk', { ids: [], action: { kind: 'addTag' } })).toBe('write')
    expect(kindForInput('products.bulk', { ids: [], action: { kind: 'delete' } })).toBe('sensitive')
  })

  it('excludes sign-in, tokens, approvals, platform and cross-store procedures', () => {
    for (const path of [
      'me',
      'account.sessions',
      'account.revokeSession',
      'account.deleteAccount',
      'apiAccess.createToken',
      'apiAccess.revoke',
      'ai.approveAction',
      'ai.undoAction',
      'onboarding.create',
      'invitations.accept',
      'bugReports.create',
      'payments.razorpayOAuthStart',
    ]) {
      expect([path, classifyAction(path)]).toEqual([path, null])
      expect(exclusionReason(path)).toBeTruthy()
    }
  })

  it('gives every router namespace an area or a reason, and counts the catalogue', () => {
    const all = routerProcedures(appRouter)
    const unmapped = [
      ...new Set(
        all
          .filter(
            (p) => !areaOf(p.path) && exclusionReason(p.path) === 'no MCP & API area covers it yet',
          )
          .map((p) => p.path.split('.')[0]),
      ),
    ]
    expect(unmapped).toEqual([])
    const counts = { read: 0, write: 0, sensitive: 0, excluded: 0 }
    for (const p of all) counts[classifyAction(p.path) ?? 'excluded'] += 1
    expect(counts.read + counts.write + counts.sensitive).toBeGreaterThan(500)
    console.info(`[mcp-actions] ${all.length} procedures`, counts)
  })

  it('finds procedures by path, never through prototype keys', () => {
    expect(procedureAt(appRouter, 'orders.fulfil')).not.toBeNull()
    expect(procedureAt(appRouter, 'orders')).toBeNull()
    expect(procedureAt(appRouter, '__proto__.toString')).toBeNull()
    expect(procedureAt(appRouter, 'orders.constructor')).toBeNull()
  })

  it('refuses access tokens what only a person may do', () => {
    expect(apiTokenRefusal('products.list')).toBeNull()
    expect(apiTokenRefusal('discounts.delete')).toBeNull()
    expect(apiTokenRefusal('payments.connect')).toBeTruthy()
    expect(apiTokenRefusal('apiAccess.createToken')).toBeTruthy()
    expect(apiTokenRefusal('ai.approveAction')).toBeTruthy()
  })

  it('names actions for people', () => {
    expect(humanName('purchaseOrders.markOrdered')).toBe('Purchase orders: mark ordered')
    expect(humanName('marketing.campaigns.schedule')).toBe('Marketing campaigns: schedule')
  })
})

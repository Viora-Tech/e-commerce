import { Blocks, Store } from '@commerce/ui/icons'
import { describe, expect, it } from 'vitest'
import type { NavItem } from '@/data/navigation'
import { pinKey, togglePin, visiblePinRows } from './sidebar-pins'

const store: NavItem = { href: '/online-store', label: 'Online store', icon: Store }
const social: NavItem = { href: '/sales-channels/social', label: 'Social media', icon: Blocks }
const gst: NavItem = {
  href: '/apps/gst-invoices/queue',
  label: 'GST invoices',
  icon: Blocks,
  base: '/apps/gst-invoices',
}
const items = [store, social, gst]
const keys = (rows: ReturnType<typeof visiblePinRows>) =>
  rows.map((r) => `${r.key}${r.pinned ? '' : ' (dot)'}`)

describe('sidebar pins', () => {
  it('keys an app row by its /apps/<id> base and a channel by its path', () => {
    expect(pinKey(gst)).toBe('/apps/gst-invoices')
    expect(pinKey(store)).toBe('/online-store')
  })

  it('shows only pinned rows, in the sidebar order', () => {
    const rows = visiblePinRows(items, ['/apps/gst-invoices', '/online-store'], [], '/orders')
    expect(keys(rows)).toEqual(['/online-store', '/apps/gst-invoices'])
  })

  it('hides an unpinned row', () => {
    expect(keys(visiblePinRows(items, ['/online-store'], [], '/products'))).toEqual([
      '/online-store',
    ])
  })

  it('shows an unpinned row with the dot while the page is inside it', () => {
    const rows = visiblePinRows(items, ['/online-store'], [], '/apps/gst-invoices/settings')
    expect(keys(rows)).toEqual(['/online-store', '/apps/gst-invoices (dot)'])
    expect(keys(visiblePinRows(items, [], [], '/sales-channels/social/meta'))).toEqual([
      '/sales-channels/social (dot)',
    ])
  })

  it('counts the default rows as pinned while nothing was ever saved', () => {
    const defaults = ['/online-store', '/sales-channels/social', '/apps/gst-invoices']
    expect(keys(visiblePinRows(items, null, defaults, '/'))).toEqual(defaults)
    // A saved empty list is a real choice: nothing pinned.
    expect(keys(visiblePinRows(items, [], defaults, '/'))).toEqual([])
  })

  it('starts from the defaults on the first press, then toggles the saved list', () => {
    const defaults = ['/online-store', '/sales-channels/social']
    expect(togglePin(null, defaults, '/sales-channels/social')).toEqual(['/online-store'])
    expect(togglePin(null, defaults, '/apps/gst-invoices')).toEqual([
      '/online-store',
      '/sales-channels/social',
      '/apps/gst-invoices',
    ])
    expect(togglePin(['/online-store'], defaults, '/online-store')).toEqual([])
  })
})

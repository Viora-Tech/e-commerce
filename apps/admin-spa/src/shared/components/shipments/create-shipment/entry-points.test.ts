import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Every "Ship" button opens the one Create shipment flow: no screen books a courier on its
 * own (the order page used to book the store's first courier straight away, with no choice).
 */

/** The shared screens (apps/admin-spa/src/shared) and the Next admin's own files (route pages). */
const ROOTS = [
  fileURLToPath(new URL('../../../', import.meta.url)),
  fileURLToPath(new URL('../../../../../../admin/src/', import.meta.url)),
]
const FLOW_DIR = ['components', 'shipments', 'create-shipment'].join(sep)

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

const files = ROOTS.flatMap((root) =>
  sourceFiles(root).map((path) => ({ path: relative(root, path), text: readFileSync(path, 'utf8') })),
)
const read = (rel: string) => files.find((f) => f.path === rel.split('/').join(sep))?.text ?? ''

/** Calls that book a parcel with a courier, or ask couriers for rates. */
const BOOKING_CALLS = [
  'api.orders.createShipment(',
  'api.shipments.bulkBook(',
  'api.shipments.quote(',
]

describe('Create shipment entry points', () => {
  it('only the Create shipment flow books couriers or asks them for rates', () => {
    const outside = files
      .filter((f) => !f.path.startsWith(FLOW_DIR))
      .flatMap((f) =>
        BOOKING_CALLS.filter((call) => f.text.includes(call)).map((call) => `${f.path}: ${call}`),
      )
    expect(outside).toEqual([])
  })

  it('one order opens the Create shipment page; several open the shared bulk dialog', () => {
    const view = read('components/orders/order-view.tsx')
    expect(view).toContain('routes.orders.ship(order.id)')
    const workspace = read('components/shipments/shipments-workspace.tsx')
    // From Shipments the page lives under /orders/shipments so the sidebar keeps Shipments lit.
    expect(workspace).toContain('routes.orders.shipment(')
    expect(read('components/shipments/shipment-order.tsx')).toContain('<CreateShipmentPage')
    expect(workspace).toMatch(
      /import CreateShipmentDialog from '[^']*create-shipment\/create-shipment-dialog'/,
    )
    expect(workspace).toContain('<CreateShipmentDialog')
    expect(read('app/(admin)/orders/[id]/ship/page.tsx')).toContain('<CreateShipmentPage')
  })

  it('a list hands one order to its page and keeps no single-order dialog (audit 3.3 #7)', () => {
    const dialog = read('components/shipments/create-shipment/create-shipment-dialog.tsx')
    expect(dialog).toContain('routes.orders.ship(only)')
    expect(dialog).toContain('shipmentHref(only, courier)')
    expect(dialog).not.toContain('DialogContent')
    const paths = files.map((f) => f.path)
    expect(paths).not.toContain(
      ['components', 'shipments', 'create-shipment', 'single-shipment-flow.tsx'].join(sep),
    )
  })

  it('the order page sends Create shipment (next step and shipment card) to the flow', () => {
    const view = read('components/orders/order-view.tsx')
    expect(view).toMatch(/onShip=\{handleShip\}/)
    expect(view).toMatch(/onBook=\{handleShip\}/)
    // The next-step card used to link off to Orders → Shipments instead of choosing a courier.
    expect(read('components/orders/order-next-step.tsx')).not.toContain('routes.orders.shipments')
  })

  it('book by order number hands its orders to the flow instead of booking them', () => {
    const dialog = read('components/shipments/book-by-number-dialog.tsx')
    expect(dialog).toContain('onShip(')
    expect(read('components/shipments/shipments-workspace.tsx')).toContain(
      'onShip={handleShipFound}',
    )
  })

  it('the old one-off booking dialogs are gone', () => {
    const paths = files.map((f) => f.path)
    expect(paths).not.toContain(['components', 'shipments', 'book-dialog.tsx'].join(sep))
    expect(paths).not.toContain(['components', 'shipments', 'courier-compare-table.tsx'].join(sep))
  })
})

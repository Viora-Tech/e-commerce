/**
 * What the Stock pages read before they render (purchase orders, inbound shipments, suppliers,
 * transfers, serial numbers): the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/stock/**), as React-free query options. Inventory is in
 * products-queries.ts.
 */
import { siteConfig } from '@commerce/config/site'
import { PURCHASE_ORDER_STATUSES, TRANSFER_STATUSES } from '@/data/inventory'
import { INBOUND_SHIPMENT_STATUSES } from '@/data/purchasing'
import { api } from '@/lib/api-client'
import { parseListQuery, type SearchParams } from '@/lib/list-query'
import { parseSerialListQuery, serialListInput } from '@/lib/serial-list'
import { orGone } from './load-guards'
import { queryKeys } from './query-keys'

/** Suppliers offered in the purchase orders filter panel: the API's largest page, A to Z. */
const PICKER_ROWS = 100

const perPage = siteConfig.ui.rowsPerPage.default

/** The store's locations (`inventory.locations`). */
export function locationsQuery() {
  return {
    queryKey: queryKeys.stock.locations,
    queryFn: () => api.inventory.locations(undefined),
  }
}

/** Purchase orders' first page, tab counts and filter choices. */
export function purchaseOrdersQuery(search: SearchParams) {
  const query = parseListQuery(search, PURCHASE_ORDER_STATUSES)
  const input = {
    page: query.page,
    perPage,
    search: query.query || undefined,
    status: query.status ?? undefined,
  }
  return {
    queryKey: queryKeys.stock.purchaseOrders(input),
    queryFn: async () => {
      const [result, counts, suppliers, locations] = await Promise.all([
        api.purchaseOrders.list(input),
        api.purchaseOrders.counts(undefined),
        api.suppliers.list({ page: 1, perPage: PICKER_ROWS }),
        api.inventory.locations(undefined),
      ])
      const facets = {
        suppliers: suppliers.rows.map((s) => ({ id: s.id, name: s.name })),
        locations: locations.map((l) => ({ id: l.id, name: l.name })),
      }
      return { query, result, counts, facets }
    },
  }
}

/** One purchase order (null when missing) with locations, landed costs and AI reading. */
export function purchaseOrderQuery(id: string) {
  return {
    queryKey: queryKeys.stock.purchaseOrder(id),
    queryFn: async () => {
      const [po, locations] = await Promise.all([
        api.purchaseOrders.get({ id }).catch(orGone),
        api.inventory.locations(undefined),
      ])
      if (!po) return { po: null, locations, costs: null, aiReading: false }
      const [costs, ai] = await Promise.all([
        api.purchaseOrders.costs({ id }),
        api.ai.status(undefined).catch(() => null),
      ])
      return { po, locations, costs, aiReading: ai?.documentReader ?? false }
    },
  }
}

/** Inbound shipments' first page and the all-statuses total. */
export function inboundShipmentsQuery(search: SearchParams) {
  const query = parseListQuery(search, INBOUND_SHIPMENT_STATUSES)
  const input = {
    page: query.page,
    perPage,
    search: query.query || undefined,
    status: query.status ?? undefined,
  }
  return {
    queryKey: queryKeys.stock.inboundShipments(input),
    queryFn: async () => {
      const [result, all] = await Promise.all([
        api.inboundShipments.list(input),
        api.inboundShipments.list({ page: 1, perPage: 1 }),
      ])
      return { query, result, allCount: all.total }
    },
  }
}

/** One inbound shipment (null when missing) with its costs and AI reading. */
export function inboundShipmentQuery(id: string) {
  return {
    queryKey: queryKeys.stock.inboundShipment(id),
    queryFn: async () => {
      const shipment = await api.inboundShipments.get({ id }).catch(orGone)
      if (!shipment) return { shipment: null, costs: null, aiReading: false }
      const [costs, ai] = await Promise.all([
        api.inboundShipments.costs({ id }),
        api.ai.status(undefined).catch(() => null),
      ])
      return { shipment, costs, aiReading: ai?.documentReader ?? false }
    },
  }
}

/** Suppliers' first page and filter choices. */
export function suppliersQuery(search: SearchParams) {
  const query = parseListQuery(search, [] as const)
  const input = { page: query.page, perPage, search: query.query || undefined }
  return {
    queryKey: queryKeys.stock.suppliers(input),
    queryFn: async () => {
      const [result, facets] = await Promise.all([
        api.suppliers.list(input),
        api.suppliers.facets(undefined),
      ])
      return { query, result, facets }
    },
  }
}

/** One supplier, null when missing. */
export function supplierQuery(id: string) {
  return {
    queryKey: queryKeys.stock.supplier(id),
    queryFn: async () => (await api.suppliers.get({ id }).catch(orGone)) ?? null,
  }
}

/** Transfers' first page, the all-statuses total and the locations. */
export function transfersQuery(search: SearchParams) {
  const query = parseListQuery(search, TRANSFER_STATUSES)
  const input = {
    page: query.page,
    perPage,
    search: query.query || undefined,
    status: query.status ?? undefined,
  }
  return {
    queryKey: queryKeys.stock.transfers(input),
    queryFn: async () => {
      const [result, all, locations] = await Promise.all([
        api.transfers.list(input),
        api.transfers.list({ page: 1, perPage: 1 }),
        api.inventory.locations(undefined),
      ])
      return { query, result, allCount: all.total, locations }
    },
  }
}

/** One transfer (null when missing) and the locations. */
export function transferQuery(id: string) {
  return {
    queryKey: queryKeys.stock.transfer(id),
    queryFn: async () => {
      const [transfer, locations] = await Promise.all([
        api.transfers.get({ id }).catch(orGone),
        api.inventory.locations(undefined),
      ])
      return { transfer: transfer ?? null, locations }
    },
  }
}

/** Serial numbers' first page, totals and filter choices for the address it opened on. */
export function serialsQuery(search: SearchParams) {
  const input = serialListInput(parseSerialListQuery(search))
  return {
    queryKey: queryKeys.stock.serials(input),
    queryFn: async () => {
      const [result, totals, products, locations] = await Promise.all([
        api.serials.list(input),
        api.serials.totals(undefined),
        api.serials.listProducts({}),
        api.inventory.locations(undefined),
      ])
      return { input, result, totals, products, locations }
    },
  }
}

/** One serial unit (null when missing) and whether the shop takes warranty claims for it. */
export function serialQuery(id: string) {
  return {
    queryKey: queryKeys.stock.serial(id),
    queryFn: async () => {
      const unit = await api.serials.get({ id }).catch(orGone)
      if (!unit) return { unit: null, claims: false }
      // "Start a replacement" only where the shop takes warranty claims and the customer has the
      // unit. A member who may not read orders is refused here, which leaves the button out.
      const taken =
        unit.status === 'sold' && unit.order
          ? await api.aftercare.summary(undefined).catch(() => null)
          : null
      return { unit, claims: taken?.warranty ?? false }
    },
  }
}

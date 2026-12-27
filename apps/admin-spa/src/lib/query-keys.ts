/**
 * Query keys for everything the SPA reads, in one place so a mutation can invalidate exactly
 * what it changed. Plain arrays and no framework imports: shared with a future SolidJS build.
 */
export const queryKeys = {
  session: ['session'] as const,
  stores: ['stores'] as const,
  shell: ['shell'] as const,
  orders: {
    all: ['orders'] as const,
    listPage: (input: object) => ['orders', 'listPage', input] as const,
    list: (input: object) => ['orders', 'list', input] as const,
    detail: (id: string) => ['orders', 'detail', id] as const,
    appActions: ['orders', 'appActions'] as const,
  },
  drafts: {
    newPage: ['drafts', 'new'] as const,
  },
  products: {
    all: ['products'] as const,
    list: (input: object) => ['products', 'list', input] as const,
    page: (id: string | null) => ['products', 'page', id ?? 'new'] as const,
    detail: (id: string) => ['products', 'detail', id] as const,
    bulkSheet: (ids: string[]) => ['products', 'bulkSheet', ids] as const,
  },
  collections: {
    list: ['collections', 'list'] as const,
    detail: (id: string | null) => ['collections', 'detail', id ?? 'new'] as const,
  },
  inventory: {
    page: (input: object) => ['inventory', 'page', input] as const,
  },
  customers: {
    all: ['customers'] as const,
    list: (input: object) => ['customers', 'list', input] as const,
    detail: (id: string) => ['customers', 'detail', id] as const,
    segments: ['customers', 'segments'] as const,
    segment: (id: string) => ['customers', 'segment', id] as const,
    companies: ['customers', 'companies'] as const,
    company: (id: string) => ['customers', 'company', id] as const,
    contractOptions: (companyId: string) => ['customers', 'contractOptions', companyId] as const,
    contract: (id: string) => ['customers', 'contract', id] as const,
  },
  discounts: {
    all: ['discounts'] as const,
    list: (input: object) => ['discounts', 'list', input] as const,
    detail: (id: string) => ['discounts', 'detail', id] as const,
  },
  stock: {
    all: ['stock'] as const,
    locations: ['stock', 'locations'] as const,
    purchaseOrders: (input: object) => ['stock', 'purchaseOrders', input] as const,
    purchaseOrder: (id: string) => ['stock', 'purchaseOrder', id] as const,
    inboundShipments: (input: object) => ['stock', 'inboundShipments', input] as const,
    inboundShipment: (id: string) => ['stock', 'inboundShipment', id] as const,
    suppliers: (input: object) => ['stock', 'suppliers', input] as const,
    supplier: (id: string) => ['stock', 'supplier', id] as const,
    transfers: (input: object) => ['stock', 'transfers', input] as const,
    transfer: (id: string) => ['stock', 'transfer', id] as const,
    serials: (input: object) => ['stock', 'serials', input] as const,
    serial: (id: string) => ['stock', 'serial', id] as const,
  },
  settings: {
    all: ['settings'] as const,
    billing: ['settings', 'billing'] as const,
    billingProfile: ['settings', 'billingProfile'] as const,
    plan: ['settings', 'plan'] as const,
    domains: ['settings', 'domains'] as const,
    businessGst: ['settings', 'businessGst'] as const,
    mcp: ['settings', 'mcp'] as const,
    mcpOverview: ['settings', 'mcpOverview'] as const,
    shippingProfile: (id: string) => ['settings', 'shippingProfile', id] as const,
    shippingZone: (id: string) => ['settings', 'shippingZone', id] as const,
    staffRoles: ['settings', 'staffRoles'] as const,
    storeHealth: ['settings', 'storeHealth'] as const,
    documentTemplates: ['settings', 'documentTemplates'] as const,
  },
}

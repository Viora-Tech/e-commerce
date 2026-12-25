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
}

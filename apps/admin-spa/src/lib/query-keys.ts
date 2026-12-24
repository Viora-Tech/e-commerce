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
}

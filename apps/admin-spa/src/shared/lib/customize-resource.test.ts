import { beforeAll, describe, expect, it, vi } from 'vitest'
import { firstResource } from './customize-resource'

const api = vi.hoisted(() => ({
  products: { list: vi.fn() },
  collections: { list: vi.fn() },
}))
vi.mock('@/lib/api-client', () => ({ api }))
// The section config pulls in every block; nothing here draws one.
vi.mock('./customize-catalog', () => ({ catalogCards: async () => [] }))

const row = (id: string, status: string) => ({ id, title: id, handle: id, imageUrl: null, status })

describe('firstResource', () => {
  beforeAll(() => {
    const all = [row('draft-pad', 'draft'), row('live-pad', 'active')]
    api.products.list.mockImplementation(async (input: { status?: string }) => ({
      items: all.filter((p) => !input.status || p.status === input.status),
    }))
    api.collections.list.mockResolvedValue([row('soon', 'draft')])
  })

  it('previews the first product the store shows, not a newer draft', async () => {
    expect((await firstResource('product'))?.handle).toBe('live-pad')
  })

  it('falls back to a draft when nothing is live', async () => {
    expect((await firstResource('collection'))?.handle).toBe('soon')
  })
})

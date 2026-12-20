import { beforeAll, describe, expect, it, vi } from 'vitest'

describe('instrumentation-client', () => {
  beforeAll(() => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), requestIdleCallback: vi.fn() })
    vi.stubGlobal('document', { readyState: 'loading', querySelector: () => null })
  })

  it("turns off zod's eval probe without importing zod, where zod itself reads it", async () => {
    await import('./instrumentation-client')
    const { config } = await import('zod')
    expect(config().jitless).toBe(true)
  })
})

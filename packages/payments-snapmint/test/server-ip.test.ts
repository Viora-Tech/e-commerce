import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  delete process.env.SNAPMINT_SERVER_IP
  vi.resetModules()
})

async function load() {
  return (await import('../src/server-ip')).snapmintServerIp
}

describe('snapmintServerIp', () => {
  it('uses SNAPMINT_SERVER_IP when set, without a lookup', async () => {
    process.env.SNAPMINT_SERVER_IP = '200.141.10.214'
    const f = vi.fn() as unknown as typeof fetch
    expect(await (await load())(f)).toBe('200.141.10.214')
    expect(f).not.toHaveBeenCalled()
  })

  it('looks the IP up once and keeps it', async () => {
    const f = vi.fn(async () => new Response('203.0.113.7\n')) as unknown as typeof fetch
    const ip = await load()
    expect(await ip(f)).toBe('203.0.113.7')
    expect(await ip(f)).toBe('203.0.113.7')
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('answers null when the lookup fails or returns junk', async () => {
    const bad = vi.fn(async () => new Response('<html>')) as unknown as typeof fetch
    expect(await (await load())(bad)).toBeNull()
    vi.resetModules()
    const down = vi.fn(async () => {
      throw new Error('down')
    }) as unknown as typeof fetch
    expect(await (await load())(down)).toBeNull()
  })
})

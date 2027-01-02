import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryKeys } from './query-keys'
import {
  clearShellCache,
  readShellCache,
  SHELL_CACHE_KEY,
  SHELL_CACHE_MAX_AGE,
  saveShellCache,
  stripForCache,
} from './shell-cache'
import { injectShellData, SHELL_DATA_ID } from './shell-inline'
import type { ShellData } from './shell-queries'

const { listeners, fetchSession } = vi.hoisted(() => ({
  listeners: [] as (() => void)[],
  fetchSession: vi.fn(),
}))
vi.mock('@/lib/auth-client', () => ({
  authClient: { $store: { listen: (_signal: string, fn: () => void) => listeners.push(fn) } },
}))
vi.mock('./session', () => ({ fetchSession: () => fetchSession(), fetchStores: async () => [] }))
vi.mock('./shell', () => ({
  activeStoreId: (s: ShellData['session']) => s.session.activeOrganizationId ?? null,
  fetchShell: async () => ({ shell: null, storefrontUrl: '' }),
}))

function memoryStorage() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  }
}

const NOW = Date.UTC(2027, 0, 2, 10)

function shellData(over: Partial<ShellData> = {}): ShellData {
  return {
    session: {
      user: { id: 'u1', name: 'Asha', email: 'asha@example.com', image: 'https://cdn/a.png' },
      session: { id: 'sess-1', activeOrganizationId: 'o1' },
    },
    stores: [{ id: 'o1', name: 'Waimers', slug: 'waimers' }],
    shell: { apps: [], trialEndsAt: new Date('2027-02-01T00:00:00.000Z') } as never,
    storefrontUrl: 'https://waimers.in',
    ...over,
  }
}

describe('shell cache', () => {
  it('keeps only what the sidebar draws: no email, no session id', () => {
    const storage = memoryStorage()
    const withToken = shellData()
    ;(withToken.session.session as Record<string, unknown>).token = 'secret-token'
    saveShellCache(withToken, storage, NOW)
    const raw = storage.raw.get(SHELL_CACHE_KEY) ?? ''
    expect(raw).not.toContain('asha@example.com')
    expect(raw).not.toContain('sess-1')
    expect(raw).not.toContain('secret-token')
    expect(JSON.parse(raw)).toMatchObject({ v: 1, userId: 'u1', savedAt: NOW })
    expect(stripForCache(withToken).session).toEqual({
      user: { id: 'u1', name: 'Asha', email: '', image: 'https://cdn/a.png' },
      session: { id: '', activeOrganizationId: 'o1' },
    })
  })

  it('reads the kept shell back with its Dates', () => {
    const storage = memoryStorage()
    saveShellCache(shellData(), storage, NOW)
    const kept = readShellCache(storage, NOW + 1000)
    expect(kept?.savedAt).toBe(NOW)
    expect(kept?.data.stores).toEqual([{ id: 'o1', name: 'Waimers', slug: 'waimers' }])
    expect((kept?.data.shell as unknown as { trialEndsAt: Date } | undefined)?.trialEndsAt).toEqual(
      new Date('2027-02-01T00:00:00.000Z'),
    )
  })

  it('throws away a copy older than a week, of another version, or broken', () => {
    const storage = memoryStorage()
    saveShellCache(shellData(), storage, NOW)
    expect(readShellCache(storage, NOW + SHELL_CACHE_MAX_AGE)).toBeNull()
    expect(storage.raw.has(SHELL_CACHE_KEY)).toBe(false)

    saveShellCache(shellData(), storage, NOW)
    storage.setItem(
      SHELL_CACHE_KEY,
      (storage.getItem(SHELL_CACHE_KEY) ?? '').replace('"v":1', '"v":0'),
    )
    expect(readShellCache(storage, NOW)).toBeNull()

    storage.setItem(SHELL_CACHE_KEY, '{oops')
    expect(readShellCache(storage, NOW)).toBeNull()
  })

  it('throws away a copy whose member or active store does not match', () => {
    const storage = memoryStorage()
    saveShellCache(shellData(), storage, NOW)
    const entry = JSON.parse(storage.getItem(SHELL_CACHE_KEY) ?? '{}')
    storage.setItem(SHELL_CACHE_KEY, JSON.stringify({ ...entry, userId: 'someone-else' }))
    expect(readShellCache(storage, NOW)).toBeNull()

    saveShellCache(
      shellData({
        session: {
          user: { id: 'u1', name: 'A', email: '' },
          session: { id: '', activeOrganizationId: 'gone' },
        },
      }),
      storage,
      NOW,
    )
    expect(readShellCache(storage, NOW)).toBeNull()
  })

  it('clearShellCache removes it; a storage that throws is ignored', () => {
    const storage = memoryStorage()
    saveShellCache(shellData(), storage, NOW)
    clearShellCache(storage)
    expect(storage.raw.size).toBe(0)
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('full')
      },
      removeItem: () => {
        throw new Error('denied')
      },
    }
    expect(() => saveShellCache(shellData(), broken, NOW)).not.toThrow()
    expect(readShellCache(broken, NOW)).toBeNull()
    expect(() => clearShellCache(broken)).not.toThrow()
  })
})

describe('shell seed and sign-out', () => {
  let storage: ReturnType<typeof memoryStorage>
  beforeEach(() => {
    storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    listeners.length = 0
    fetchSession.mockReset()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('seeds from the page first, as fresh data, and keeps it', async () => {
    const { seedShell } = await import('./shell-boot')
    const qc = new QueryClient()
    const html = injectShellData('<head></head>', {
      v: 1,
      session: shellData().session,
      stores: shellData().stores,
      shell: null,
      storefrontUrl: '',
    })
    const text = html.slice(
      html.indexOf('>', html.indexOf(SHELL_DATA_ID)) + 1,
      html.indexOf('</script>'),
    )
    const doc = { getElementById: () => ({ textContent: text, remove() {} }) } as never
    expect(seedShell(qc, doc, storage, NOW)).toBe('inline')
    expect(qc.getQueryState(queryKeys.shell)?.dataUpdatedAt).toBe(NOW)
    expect(readShellCache(storage, NOW)?.data.session.user.id).toBe('u1')
  })

  it('seeds from the kept copy as stale, so it is read again', async () => {
    const { seedShell } = await import('./shell-boot')
    const qc = new QueryClient()
    saveShellCache(shellData(), storage, NOW)
    expect(seedShell(qc, { getElementById: () => null } as never, storage, NOW)).toBe('cache')
    expect(qc.getQueryData<ShellData>(queryKeys.shell)?.stores[0]?.id).toBe('o1')
    expect(qc.getQueryState(queryKeys.shell)?.dataUpdatedAt).toBe(0)
    expect(
      seedShell(new QueryClient(), { getElementById: () => null } as never, memoryStorage(), NOW),
    ).toBeNull()
  })

  it('a read that finds nobody signed in clears the kept copy', async () => {
    const { shellQuery, SignedOut } = await import('./shell-queries')
    saveShellCache(shellData(), storage, NOW)
    fetchSession.mockResolvedValue(null)
    await expect(shellQuery().queryFn()).rejects.toBeInstanceOf(SignedOut)
    expect(storage.raw.has(SHELL_CACHE_KEY)).toBe(false)
  })

  it('a fresh read replaces the kept copy', async () => {
    const { shellQuery } = await import('./shell-queries')
    fetchSession.mockResolvedValue({
      user: { id: 'u2', name: 'Ravi', email: 'ravi@example.com' },
      session: { id: 's', activeOrganizationId: null },
    })
    await shellQuery().queryFn()
    expect(readShellCache(storage, Date.now())?.data.session.user.name).toBe('Ravi')
  })

  it('boot: sign-out (session signal) clears it; a kept shell for a signed-out member redirects', async () => {
    const { bootShell } = await import('./shell-boot')
    vi.stubGlobal('window', { location: { pathname: '/orders' } })
    vi.stubGlobal('document', { getElementById: () => null })
    saveShellCache(shellData(), storage, Date.now())
    fetchSession.mockResolvedValue(null)
    const qc = new QueryClient()
    const onSignedOut = vi.fn()
    expect(bootShell(qc, onSignedOut)).toBe('cache')
    await vi.waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce())
    expect(qc.getQueryData(queryKeys.shell)).toBeUndefined()

    saveShellCache(shellData(), storage, Date.now())
    expect(listeners).toHaveLength(1)
    listeners[0]?.()
    expect(storage.raw.has(SHELL_CACHE_KEY)).toBe(false)
  })

  it('boot: does nothing on the sign-in page', async () => {
    const { bootShell } = await import('./shell-boot')
    vi.stubGlobal('window', { location: { pathname: '/login' } })
    expect(bootShell(new QueryClient(), vi.fn())).toBeNull()
    expect(fetchSession).not.toHaveBeenCalled()
  })
})

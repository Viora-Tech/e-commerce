import { describe, expect, it } from 'vitest'
import { appSecretProof, graphClient, socialMetaApp, usageFromHeaders } from '../src/graph'
import { discoverSocialAccounts, SocialConnectError } from '../src/meta-connect'
import { MetaGraphError } from '../src/meta-error'
import { ContainerGoneError, publishFacebook, publishInstagram } from '../src/networks'

const app = { appId: '2698025377367158', appSecret: 'secret', configId: null }

type Call = { url: URL; body: URLSearchParams | null }

/** A fake Graph: answers by path, records every call. Never reaches Meta. */
function fakeGraph(
  answer: (path: string, call: Call) => unknown,
  headers: Record<string, string> = {},
) {
  const calls: Call[] = []
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const body = init?.body instanceof URLSearchParams ? init.body : null
    const call = { url, body }
    calls.push(call)
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, '')
    const out = answer(path, call)
    const status = (out as { status?: number })?.status ?? 200
    return new Response(JSON.stringify(out), { status, headers })
  }) as typeof fetch
  return { impl, calls }
}

describe('socialMetaApp', () => {
  it('needs the app id and secret; the login configuration is optional', () => {
    expect(socialMetaApp({ META_APP_ID: '1' })).toBeNull()
    expect(socialMetaApp({ META_APP_ID: '1', META_APP_SECRET: 's' })).toEqual({
      appId: '1',
      appSecret: 's',
      configId: null,
    })
    expect(
      socialMetaApp({ META_APP_ID: '1', META_APP_SECRET: 's', META_SOCIAL_CONFIG_ID: ' 9 ' })
        ?.configId,
    ).toBe('9')
  })
})

describe('graph client', () => {
  it('signs every call with appsecret_proof and reads Meta errors', async () => {
    const { impl, calls } = fakeGraph(() => ({
      status: 400,
      error: { message: 'Invalid', code: 190, error_subcode: 463 },
    }))
    const err = await graphClient(impl, app)
      .get('me', 'tok')
      .catch((e) => e)
    expect(err).toBeInstanceOf(MetaGraphError)
    expect(err).toMatchObject({ status: 400, code: 190, subcode: 463 })
    expect(calls[0]?.url.searchParams.get('appsecret_proof')).toBe(appSecretProof('tok', 'secret'))
  })

  it('reads the highest usage from both headers', () => {
    const headers = new Headers({
      'x-app-usage': '{"call_count":12,"total_time":30,"total_cputime":5}',
      'x-business-use-case-usage': '{"123":[{"type":"pages","call_count":85,"total_time":1}]}',
    })
    expect(usageFromHeaders(headers)).toBe(85)
    expect(usageFromHeaders(new Headers({ 'x-app-usage': 'not json' }))).toBe(0)
  })
})

describe('connect discovery', () => {
  it('saves each Page and its linked Instagram account with the Page token', async () => {
    const { impl } = fakeGraph((path) => {
      if (path === 'oauth/access_token') return { access_token: 'user-token' }
      if (path === 'me') return { id: '555' }
      return {
        data: [
          {
            id: 'p1',
            name: 'Waimers',
            access_token: 'page-token',
            instagram_business_account: { id: 'ig1', username: 'waimers' },
          },
          { id: 'p2', name: 'No IG Page', access_token: 'page2' },
        ],
      }
    })
    const found = await discoverSocialAccounts(impl, app, 'code-from-popup')
    expect(found.metaUserId).toBe('555')
    expect(found.accounts.map((a) => [a.network, a.externalId, a.token])).toEqual([
      ['facebook', 'p1', 'page-token'],
      ['instagram', 'ig1', 'page-token'],
      ['facebook', 'p2', 'page2'],
    ])
    expect(found.notes).toEqual([{ pageName: 'No IG Page', code: 'ig_not_linked' }])
  })

  it('says so when no Page was shared', async () => {
    const { impl } = fakeGraph((path) =>
      path === 'oauth/access_token'
        ? { access_token: 't' }
        : path === 'me'
          ? { id: '1' }
          : { data: [] },
    )
    const err = await discoverSocialAccounts(impl, app, 'code-from-popup').catch((e) => e)
    expect(err).toBeInstanceOf(SocialConnectError)
    expect(err.code).toBe('no_pages')
  })
})

describe('Instagram publish', () => {
  const input = { externalId: 'ig1', token: 't', imageUrls: ['https://cdn/a.jpg'], caption: 'Hi' }
  const noSleep = async () => {}

  it('creates a container, saves it, waits for FINISHED and publishes', async () => {
    const saved: string[] = []
    const { impl, calls } = fakeGraph((path) => {
      if (path === 'ig1/media') return { id: 'c1' }
      if (path === 'c1') return { status_code: 'FINISHED' }
      if (path === 'ig1/media_publish') return { id: 'm1' }
      return { permalink: 'https://instagram.com/p/x' }
    })
    const r = await publishInstagram(
      {
        graph: graphClient(impl, app),
        onContainer: async (id) => void saved.push(id),
        sleep: noSleep,
      },
      input,
      null,
    )
    expect(r).toMatchObject({
      state: 'published',
      remoteId: 'm1',
      permalink: 'https://instagram.com/p/x',
    })
    expect(saved).toEqual(['c1'])
    expect(
      calls.find((c) => c.url.pathname.endsWith('/media_publish'))?.body?.get('creation_id'),
    ).toBe('c1')
  })

  it('reuses a saved container and hands back not_ready after five checks', async () => {
    const { impl, calls } = fakeGraph(() => ({ status_code: 'IN_PROGRESS' }))
    const r = await publishInstagram(
      { graph: graphClient(impl, app), onContainer: async () => {}, sleep: noSleep },
      input,
      'c9',
    )
    expect(r).toEqual({ state: 'not_ready', containerId: 'c9', usage: 0 })
    expect(calls).toHaveLength(5)
    expect(calls.some((c) => c.url.pathname.endsWith('ig1/media'))).toBe(false)
  })

  it('a failed or expired container must be made again', async () => {
    const { impl } = fakeGraph(() => ({ status_code: 'EXPIRED' }))
    const err = await publishInstagram(
      { graph: graphClient(impl, app), onContainer: async () => {}, sleep: noSleep },
      input,
      'c9',
    ).catch((e) => e)
    expect(err).toBeInstanceOf(ContainerGoneError)
  })

  it('makes a carousel from several pictures', async () => {
    let n = 0
    const { impl, calls } = fakeGraph((path) => {
      if (path === 'ig1/media') return { id: `c${++n}` }
      if (path === 'ig1/media_publish') return { id: 'm1' }
      return { status_code: 'FINISHED' }
    })
    await publishInstagram(
      { graph: graphClient(impl, app), onContainer: async () => {}, sleep: noSleep },
      { ...input, imageUrls: ['https://cdn/a.jpg', 'https://cdn/b.jpg'] },
      null,
    )
    const parent = calls.filter((c) => c.url.pathname.endsWith('ig1/media'))[2]
    expect(parent?.body?.get('media_type')).toBe('CAROUSEL')
    expect(parent?.body?.get('children')).toBe('c1,c2')
  })
})

describe('Facebook publish', () => {
  it('posts one photo with the caption and reads its link', async () => {
    const { impl, calls } = fakeGraph((path) =>
      path === 'p1/photos'
        ? { id: 'ph1', post_id: 'p1_99' }
        : { permalink_url: 'https://fb.com/p1_99' },
    )
    const r = await publishFacebook(graphClient(impl, app), {
      externalId: 'p1',
      token: 't',
      imageUrls: ['https://cdn/a.jpg'],
      caption: 'Hello https://shop.test/products/a',
    })
    expect(r).toMatchObject({
      state: 'published',
      remoteId: 'p1_99',
      permalink: 'https://fb.com/p1_99',
    })
    expect(calls[0]?.body?.get('url')).toBe('https://cdn/a.jpg')
  })
})

/** SOURCE OF TRUTH: app embeds tests. WHAT resolveAppEmbeds defaults, saved settings and dropped keys; appEmbedSources installed-only and namespace check. embedDrawsOn/embedOnFor page kinds. WHY the storefront and the editor must agree on what is on. No database. */
import { describe, expect, it } from 'vitest'
import { appEmbedSources, embedDrawsOn, embedOnFor, resolveAppEmbeds } from './app-embeds'

const chat = {
  type: 'inbox/Chat',
  label: 'Online store chat',
  fields: {},
  defaultProps: { greeting: 'Hi', position: 'right' },
  drawsOn: 'every-page' as const,
  render: () => null,
}
const popup = { ...chat, type: 'forms/Popup', label: 'Pop-up', enabledByDefault: true }
const plugins = [
  { id: 'inbox', name: 'Inbox', storefront: { embeds: [chat] } },
  { id: 'forms', name: 'Forms', storefront: { embeds: [popup] } },
  { id: 'reviews', name: 'Reviews' },
]

describe('appEmbedSources', () => {
  it('lists only installed apps’ embeds, with their app', () => {
    const sources = appEmbedSources(plugins, new Set(['inbox', 'reviews']))
    expect(sources.map((s) => [s.appName, s.embed.type])).toEqual([['Inbox', 'inbox/Chat']])
  })

  it('refuses an embed that is not namespaced by its app', () => {
    const bad = [
      { id: 'inbox', name: 'Inbox', storefront: { embeds: [{ ...chat, type: 'Chat' }] } },
    ]
    expect(() => appEmbedSources(bad, new Set(['inbox']))).toThrow(/namespaced/)
  })
})

describe('resolveAppEmbeds', () => {
  const sources = appEmbedSources(plugins, new Set(['inbox', 'forms']))

  it('uses each embed’s default until the theme says otherwise', () => {
    const r = resolveAppEmbeds(sources, {})
    expect(r.map((e) => [e.embed.type, e.enabled])).toEqual([
      ['inbox/Chat', false],
      ['forms/Popup', true],
    ])
    expect(r[0]?.props).toEqual({ greeting: 'Hi', position: 'right' })
  })

  it('applies the theme’s switch and changed settings, dropping settings the embed lost', () => {
    const r = resolveAppEmbeds(sources, {
      'inbox/Chat': { enabled: true, settings: { greeting: 'Namaste', gone: 1 } },
      'forms/Popup': { enabled: false, settings: {} },
    })
    expect(r[0]).toMatchObject({ enabled: true, props: { greeting: 'Namaste', position: 'right' } })
    expect(r[0]?.props).not.toHaveProperty('gone')
    expect(r[1]?.enabled).toBe(false)
  })
})

describe('embedDrawsOn / embedOnFor', () => {
  const productOnly = { drawsOn: ['product', 'collection', 'search', 'cart'] as const }

  it('every-page draws everywhere; a list only on its kinds', () => {
    expect(embedDrawsOn({ drawsOn: 'every-page' }, 'page')).toBe(true)
    expect(embedDrawsOn(productOnly, 'product')).toBe(true)
    expect(embedDrawsOn(productOnly, 'collection')).toBe(true)
    expect(embedDrawsOn(productOnly, 'home')).toBe(false)
    expect(embedDrawsOn(productOnly, 'page')).toBe(false)
    expect(embedDrawsOn(productOnly, 'blog')).toBe(false)
  })

  it('treats a missing value as every page (the safe side)', () => {
    expect(embedDrawsOn({} as never, 'home')).toBe(true)
  })

  it('counts only embeds that are on and draw on the kind', () => {
    const breaks = {
      ...chat,
      type: 'quantity-breaks/Offer',
      ...productOnly,
      enabledByDefault: true,
    }
    const sources = appEmbedSources(
      [
        { id: 'inbox', name: 'Inbox', storefront: { embeds: [chat] } },
        { id: 'quantity-breaks', name: 'Quantity breaks', storefront: { embeds: [breaks] } },
      ],
      new Set(['inbox', 'quantity-breaks']),
    )
    const r = resolveAppEmbeds(sources, {})
    expect(embedOnFor(r, 'page')).toBe(false)
    expect(embedOnFor(r, 'home')).toBe(false)
    expect(embedOnFor(r, 'product')).toBe(true)
    const chatOn = resolveAppEmbeds(sources, { 'inbox/Chat': { enabled: true, settings: {} } })
    expect(embedOnFor(chatOn, 'page')).toBe(true)
    const breaksOff = resolveAppEmbeds(sources, {
      'quantity-breaks/Offer': { enabled: false, settings: {} },
    })
    expect(embedOnFor(breaksOff, 'product')).toBe(false)
  })
})

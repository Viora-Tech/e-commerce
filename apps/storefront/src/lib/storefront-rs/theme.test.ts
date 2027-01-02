/** SOURCE OF TRUTH: tests for asking the Rust server for a theme's contact / newsletter post — WHAT: only while `STOREFRONT_RS_ACTIONS` names `theme`; Rust's answer goes back as is, `x-rs-outbox` nudges the relay and is dropped; a hand-back means Next does it / WHY: the Rust storefront answers these forms (storefront-rs `actions/theme_forms.rs`) and the outbox relay is woken from Next */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  ask: vi.fn(),
  nudge: vi.fn(async () => undefined),
  groups: new Set<string>(['theme']),
}))

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'shop.test', 'x-store-id': 'store-1' }),
}))
vi.mock('@commerce/config', () => ({ settingsSecret: () => 'secret' }))
vi.mock('../outbox', () => ({ nudgeOutbox: m.nudge }))
vi.mock('./state', () => ({
  rustEnv: () => ({ url: 'http://rs:4600', timeoutMs: 1000, actions: m.groups }),
}))
vi.mock('./action', () => ({ askRustAction: m.ask }))

const { themeActionFromRust } = await import('./theme')

const post = () =>
  new Request('http://shop.test/theme-actions/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'contact[email]=a@b.co&contact[body]=hi',
  })

describe('themeActionFromRust', () => {
  beforeEach(() => {
    m.ask.mockReset()
    m.nudge.mockClear()
    m.groups = new Set(['theme'])
  })

  it('stays on Next while the group is off', async () => {
    m.groups = new Set(['cart'])
    expect(await themeActionFromRust(post(), 'theme/contact')).toBeNull()
    expect(m.ask).not.toHaveBeenCalled()
  })

  it('passes a 303 on and nudges the outbox after a kept message', async () => {
    const res = new Response(null, {
      status: 303,
      headers: { location: '/pages/contact?form_posted=contact', 'x-rs-outbox': '1' },
    })
    m.ask.mockResolvedValue({ response: res, reason: null })
    const out = await themeActionFromRust(post(), 'theme/contact')
    expect(out?.status).toBe(303)
    expect(out?.headers.get('location')).toBe('/pages/contact?form_posted=contact')
    expect(out?.headers.get('x-rs-outbox')).toBeNull()
    expect(m.nudge).toHaveBeenCalledWith('store-1')
    const ask = m.ask.mock.calls[0]?.[0]
    expect(ask.action).toBe('theme/contact')
    expect(ask.method).toBe('POST')
    expect(ask.storeId).toBe('store-1')
    expect(new TextDecoder().decode(ask.body)).toBe('contact[email]=a@b.co&contact[body]=hi')
  })

  it('does not nudge when nothing was written', async () => {
    const res = new Response(null, { status: 303, headers: { location: '/?form_posted=customer' } })
    m.ask.mockResolvedValue({ response: res, reason: null })
    expect((await themeActionFromRust(post(), 'theme/newsletter'))?.status).toBe(303)
    expect(m.nudge).not.toHaveBeenCalled()
  })

  it('passes Notify me JSON on as it is', async () => {
    m.ask.mockResolvedValue({ response: Response.json({ status: 'done' }), reason: null })
    const req = new Request('http://shop.test/theme-actions/island-notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"variantId":"v","email":"a@b.co"}',
    })
    const out = await themeActionFromRust(req, 'theme/notify')
    expect(await out?.json()).toEqual({ status: 'done' })
    expect(m.ask.mock.calls[0]?.[0].action).toBe('theme/notify')
    expect(m.nudge).not.toHaveBeenCalled()
  })

  it('asks a GET with its query and no body (the market suggestion)', async () => {
    const res = Response.json({ suggestion: null }, { headers: { 'cache-control': 'private, no-store' } })
    m.ask.mockResolvedValue({ response: res, reason: null })
    const req = new Request('http://shop.test/theme-actions/market-suggestion?path=%2Fae%2Fx')
    const out = await themeActionFromRust(req, 'theme/market-suggestion')
    expect(await out?.json()).toEqual({ suggestion: null })
    const ask = m.ask.mock.calls[0]?.[0]
    expect(ask.action).toBe('theme/market-suggestion?path=%2Fae%2Fx')
    expect(ask.method).toBe('GET')
    expect(ask.body).toBeNull()
  })

  it('hands back to Next', async () => {
    m.ask.mockResolvedValue({ response: null, reason: 'theme:redis' })
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    expect(await themeActionFromRust(post(), 'theme/newsletter')).toBeNull()
    expect(info).toHaveBeenCalledWith('[rust] theme/newsletter to Next: theme:redis')
    info.mockRestore()
  })
})

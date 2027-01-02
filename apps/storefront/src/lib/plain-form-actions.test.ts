/** SOURCE OF TRUTH: tests for the plain POST twins of the emailed-link pages' server actions — WHAT: `/theme-actions/<name>` for COD answer, newsletter confirm, unsubscribe / resubscribe, stop review emails, track order and returns steps 1-2 runs the same checks as the server actions (signed token, store from the hostname, rate limits), answers 303 to the next page, refuses GET and cross-site posts / WHY: storefront-rs draws these pages and cannot post to a Next server action */
import { unsubscribeToken } from '@commerce/core'
import { unsubscribeToken as reviewToken } from '@commerce/plugin-reviews/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SECRET = 'test-settings-secret-0123456789abcdef'

const m = vi.hoisted(() => ({
  rows: [] as unknown[][],
  limited: vi.fn(),
  codAnswer: vi.fn(),
  nlConfirm: vi.fn(),
  enrol: vi.fn(),
  unsubscribe: vi.fn(),
  resubscribe: vi.fn(),
  optOut: vi.fn(),
  nudge: vi.fn(),
  revalidate: vi.fn(),
  cookieSet: vi.fn(),
  currentCustomer: vi.fn(),
  cookieOrder: vi.fn(),
  setReturnsCookie: vi.fn(),
  clearReturnsCookie: vi.fn(),
  requestCode: vi.fn(),
  deliverCode: vi.fn(),
  verifyCode: vi.fn(),
  revoke: vi.fn(),
  rust: vi.fn(),
}))

/** A query builder whose `where` answers the next queued rows. */
const tx = {
  select: () => tx,
  from: () => tx,
  where: async () => m.rows.shift() ?? [],
}

vi.mock('@commerce/config', async (original) => ({
  ...(await original<typeof import('@commerce/config')>()),
  settingsSecret: () => SECRET,
  loadEnv: () => ({ SETTINGS_SECRET: SECRET, REDIS_URL: '' }),
}))
vi.mock('@commerce/core', async (original) => ({
  ...(await original<typeof import('@commerce/core')>()),
  answerCodConfirmation: m.codAnswer,
  confirmNewsletterSignup: m.nlConfirm,
  enrolSubscriber: m.enrol,
  unsubscribeCustomer: m.unsubscribe,
  resubscribeCustomer: m.resubscribe,
  requestLoginCode: m.requestCode,
  deliverLoginCode: m.deliverCode,
  verifyLoginCode: m.verifyCode,
  revokeCustomerSession: m.revoke,
}))
vi.mock('@commerce/core/registries', () => ({
  registriesForStore: async () => ({ notifications: {} }),
}))
vi.mock('@commerce/plugin-reviews/server', async (original) => ({
  ...(await original<typeof import('@commerce/plugin-reviews/server')>()),
  optOutOfReviewEmails: m.optOut,
}))
vi.mock('next/cache', () => ({ revalidatePath: m.revalidate }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, set: m.cookieSet, delete: vi.fn() }),
  headers: async () => new Headers({ 'x-store-id': 's1', 'x-forwarded-for': '1.2.3.4' }),
}))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`)
  },
}))
vi.mock('next/server', () => ({ after: vi.fn() }))
vi.mock('./request-store', () => ({ requestStoreId: async () => 's1' }))
vi.mock('./rate-limit', () => ({ clientIp: () => '1.2.3.4', rateLimited: m.limited }))
vi.mock('./outbox', () => ({ nudgeOutbox: m.nudge }))
vi.mock('./store-context', () => ({
  inStore: async (_: string, work: (t: unknown) => unknown) => work(tx),
}))
vi.mock('./customer-session', () => ({ currentCustomer: m.currentCustomer }))
vi.mock('./dev-otp', () => ({ devOtpEnabled: () => false, rememberDevOtp: vi.fn() }))
vi.mock('./returns-session', () => ({
  returnsCookieOrder: m.cookieOrder,
  setReturnsCookie: m.setReturnsCookie,
  clearReturnsCookie: m.clearReturnsCookie,
}))
vi.mock('./db', () => ({ db: () => ({}) }))
vi.mock('./request-log', () => ({ withEvlog: (handler: unknown) => handler }))
vi.mock('./hono-island/actions', () => ({ islandAction: vi.fn(async () => null) }))
vi.mock('./liquid-editor-sections', () => ({ editorSectionsResponse: vi.fn() }))
vi.mock('./liquid-static-section', () => ({ renderStaticLiquidSection: vi.fn() }))
vi.mock('./contact-actions', () => ({ submitContact: vi.fn() }))
vi.mock('./privacy-actions', () => ({ recordConsentAction: vi.fn() }))
vi.mock('./recommendations-route', () => ({ recommendationsResponse: vi.fn() }))
vi.mock('./storefront-rs/theme', () => ({ themeActionFromRust: m.rust }))

const { GET, POST } = await import('../app/-s/[storeId]/theme-actions/[action]/route')
const { answerCodAction } = await import('./cod-actions')

const HOST = 'shop.example.in'

/** A plain HTML form post to `/theme-actions/<action>`, from this shop's page unless told not. */
function post(
  action: string,
  fields: Record<string, string>,
  origin: string | null = `https://${HOST}`,
  extra: Record<string, string> = {},
) {
  const headers = new Headers({
    host: HOST,
    'content-type': 'application/x-www-form-urlencoded',
    ...extra,
  })
  if (origin !== null) headers.set('origin', origin)
  const req = new Request(`https://${HOST}/-s/s1/theme-actions/${action}`, {
    method: 'POST',
    headers,
    body: new URLSearchParams(fields).toString(),
  })
  return POST(req, { params: Promise.resolve({ storeId: 's1', action }) })
}

const location = (r: Response) => r.headers.get('location')

beforeEach(() => {
  vi.clearAllMocks()
  m.rows = []
  m.limited.mockResolvedValue({ ok: true })
  m.currentCustomer.mockResolvedValue(null)
  m.cookieOrder.mockResolvedValue(null)
  // Rust off (`STOREFRONT_RS_ACTIONS` without `theme`): Next does every action itself.
  m.rust.mockResolvedValue(null)
  // Core's COD answer checks the signed token; here only "good" is a valid one.
  m.codAnswer.mockImplementation(async (_ctx: unknown, token: string) =>
    token === 'good' ? { ok: true, status: 'confirmed' } : { ok: false, reason: 'invalid' },
  )
})

describe('every plain form action', () => {
  const ACTIONS = [
    'cod-answer',
    'newsletter-confirm',
    'unsubscribe',
    'resubscribe',
    'review-stop',
    'track-order',
    'returns-find',
    'returns-resend',
    'returns-verify',
    'returns-leave',
  ]

  it.each(ACTIONS)('%s refuses a GET (a link scanner changes nothing)', async (action) => {
    const r = await GET(new Request(`https://${HOST}/theme-actions/${action}`), {
      params: Promise.resolve({ storeId: 's1', action }),
    })
    expect(r.status).toBe(405)
    expect(r.headers.get('allow')).toBe('POST')
  })

  it.each(ACTIONS)('%s refuses a post from another site', async (action) => {
    const r = await post(action, { token: 'good', answer: 'confirm' }, 'https://evil.example')
    expect(r.status).toBe(403)
    expect(m.codAnswer).not.toHaveBeenCalled()
    expect(m.unsubscribe).not.toHaveBeenCalled()
    expect(m.limited).not.toHaveBeenCalled()
  })

  it('refuses a post with neither Origin nor Referer, and Origin: null', async () => {
    expect((await post('cod-answer', { token: 'good', answer: 'confirm' }, null)).status).toBe(403)
    expect((await post('cod-answer', { token: 'good', answer: 'confirm' }, 'null')).status).toBe(
      403,
    )
    expect(m.codAnswer).not.toHaveBeenCalled()
  })

  it("takes this shop's Referer when a browser sent no Origin", async () => {
    const r = await post('cod-answer', { token: 'good', answer: 'confirm' }, null, {
      referer: `https://${HOST}/cod/good`,
    })
    expect(r.status).toBe(303)
  })
})

describe('cod-answer', () => {
  it('answers with the token and goes back to the confirm page, done', async () => {
    const r = await post('cod-answer', { token: 'good', answer: 'confirm' })
    expect(r.status).toBe(303)
    expect(location(r)).toBe('/cod/good?done=confirmed')
    expect(m.codAnswer.mock.calls[0]?.[0]).toMatchObject({ storeId: 's1' })
    expect(m.codAnswer.mock.calls[0]?.slice(1)).toEqual(['good', SECRET, 'confirm'])
  })

  it('a bad token changes nothing and says invalid', async () => {
    const r = await post('cod-answer', { token: 'forged', answer: 'cancel' })
    expect(location(r)).toBe('/cod/forged?done=invalid')
    expect(m.nudge).not.toHaveBeenCalled()
  })

  it('a second press gets the answer already given (core keeps the first)', async () => {
    m.codAnswer.mockResolvedValue({ ok: true, status: 'cancelled' })
    await post('cod-answer', { token: 'good', answer: 'cancel' })
    const again = await post('cod-answer', { token: 'good', answer: 'cancel' })
    expect(location(again)).toBe('/cod/good?done=cancelled')
  })

  it('stops a script hammering one link, as the server action does', async () => {
    m.limited.mockResolvedValue({ ok: false })
    const r = await post('cod-answer', { token: 'good', answer: 'confirm' })
    expect(location(r)).toBe('/cod/good')
    expect(m.codAnswer).not.toHaveBeenCalled()
    await expect(answerCodAction('good', 'confirm')).rejects.toThrow('redirect:/cod/good')
  })

  it('refuses an answer that is neither confirm nor cancel', async () => {
    expect((await post('cod-answer', { token: 'good', answer: 'refund' })).status).toBe(422)
    expect(m.codAnswer).not.toHaveBeenCalled()
  })

  it('the server action lands where the plain form does', async () => {
    await expect(answerCodAction('good', 'confirm')).rejects.toThrow(
      'redirect:/cod/good?done=confirmed',
    )
  })
})

describe('newsletter-confirm', () => {
  it('confirms a good token and enrols the address once', async () => {
    m.nlConfirm.mockResolvedValueOnce({ ok: true, alreadyConfirmed: false, email: 'a@b.in' })
    const r = await post('newsletter-confirm', { token: 'tok' })
    expect(r.status).toBe(303)
    expect(location(r)).toBe('/newsletter/confirm/tok')
    expect(m.nlConfirm).toHaveBeenCalledWith(tx, 's1', 'tok', SECRET)
    expect(m.enrol).toHaveBeenCalledWith(tx, 's1', 'a@b.in', SECRET)
  })

  it('a replay finds it already confirmed and enrols nobody twice', async () => {
    m.nlConfirm.mockResolvedValue({ ok: true, alreadyConfirmed: true, email: 'a@b.in' })
    await post('newsletter-confirm', { token: 'tok' })
    expect(m.enrol).not.toHaveBeenCalled()
  })

  it('a bad token enrols nobody', async () => {
    m.nlConfirm.mockResolvedValue({ ok: false })
    const r = await post('newsletter-confirm', { token: 'forged' })
    expect(location(r)).toBe('/newsletter/confirm/forged')
    expect(m.enrol).not.toHaveBeenCalled()
  })
})

describe('unsubscribe and resubscribe', () => {
  const good = unsubscribeToken('s1', 'c1', SECRET)

  it('a signed link unsubscribes its customer, and a replay does the same harmless thing', async () => {
    const r = await post('unsubscribe', { token: good })
    expect(r.status).toBe(303)
    expect(location(r)).toBe(`/unsubscribe/${encodeURIComponent(good)}`)
    expect(m.unsubscribe).toHaveBeenCalledWith(tx, 'c1')
    await post('unsubscribe', { token: good })
    expect(m.unsubscribe).toHaveBeenCalledTimes(2)
    expect(m.resubscribe).not.toHaveBeenCalled()
  })

  it('resubscribes with the same link', async () => {
    await post('resubscribe', { token: good })
    expect(m.resubscribe).toHaveBeenCalledWith(tx, 'c1')
  })

  it('a forged signature changes nobody', async () => {
    const forged = `s1.c2.${good.split('.')[2]}`
    const r = await post('unsubscribe', { token: forged })
    expect(r.status).toBe(303)
    expect(m.unsubscribe).not.toHaveBeenCalled()
  })

  it("another store's link never changes this store's customer", async () => {
    await post('unsubscribe', { token: unsubscribeToken('s2', 'c1', SECRET) })
    expect(m.unsubscribe).not.toHaveBeenCalled()
  })
})

describe('review-stop', () => {
  it('a signed link stops its review request, and a replay is harmless', async () => {
    const t = reviewToken(SECRET, 's1', 'rq1')
    const r = await post('review-stop', { token: t })
    expect(r.status).toBe(303)
    expect(location(r)).toBe(`/reviews/unsubscribe?t=${encodeURIComponent(t)}&done=1`)
    expect(m.optOut).toHaveBeenCalledWith(tx, 'rq1')
    await post('review-stop', { token: t })
    expect(m.optOut).toHaveBeenCalledTimes(2)
  })

  it("a bad token or another store's link changes nothing", async () => {
    await post('review-stop', { token: 'forged' })
    await post('review-stop', { token: reviewToken(SECRET, 's2', 'rq1') })
    expect(m.optOut).not.toHaveBeenCalled()
  })
})

describe('track-order', () => {
  const ORDER = { id: 'o1', email: 'aman@gmail.com', phone: '9812345678' }

  it("opens the order's page with its token in the cookie, not the address bar", async () => {
    m.rows = [[ORDER]]
    const r = await post('track-order', { number: '#1042', contact: 'Aman@Gmail.com' })
    expect(r.status).toBe(303)
    expect(location(r)).not.toContain('t=')
    expect(location(r)).toContain('1042')
    expect(m.cookieSet).toHaveBeenCalledTimes(1)
  })

  it('says only not-found for a wrong pair, and stops after too many tries', async () => {
    m.rows = [[ORDER]]
    const wrong = await post('track-order', { number: '1042', contact: '9999999999' })
    expect(location(wrong)).toBe('/track-order?error=not-found')
    expect(m.cookieSet).not.toHaveBeenCalled()
    m.limited.mockResolvedValue({ ok: false })
    const limited = await post('track-order', { number: '1042', contact: ORDER.email })
    expect(location(limited)).toBe('/track-order?error=limited')
  })
})

describe('the Rust server (STOREFRONT_RS_ACTIONS=theme)', () => {
  it.each([
    ['unsubscribe', 'theme/unsubscribe'],
    ['resubscribe', 'theme/resubscribe'],
    ['track-order', 'theme/track-order'],
    ['review-stop', 'theme/review-stop'],
    ['cod-answer', 'theme/cod-answer'],
  ])('%s takes its answer when it gives one, and Next does nothing', async (action, name) => {
    m.rust.mockResolvedValueOnce(new Response(null, { status: 303, headers: { location: '/x' } }))
    const r = await post(action, { token: 'good', number: '1', contact: 'a@b.co', answer: 'confirm' })
    expect(m.rust).toHaveBeenCalledWith(expect.any(Request), name)
    expect(location(r)).toBe('/x')
    expect(m.unsubscribe).not.toHaveBeenCalled()
    expect(m.resubscribe).not.toHaveBeenCalled()
    expect(m.optOut).not.toHaveBeenCalled()
    expect(m.codAnswer).not.toHaveBeenCalled()
    expect(m.limited).not.toHaveBeenCalled()
  })

  it('is never asked for a post from another site, nor for the actions it does not do', async () => {
    await post('unsubscribe', { token: 'good' }, 'https://evil.example')
    await post('newsletter-confirm', { token: 'good' })
    expect(m.rust).not.toHaveBeenCalled()
  })
})

describe('returns steps', () => {
  const ORDER = {
    id: 'o1',
    number: 2624,
    email: 'aman@gmail.com',
    phone: '9812345678',
    customerId: 'c1',
  }

  it('step 1 emails a code and keeps the order pending; JSON gets the masked address', async () => {
    m.rows = [[ORDER], [{ n: 3 }]]
    m.requestCode.mockResolvedValue({ ok: true, email: ORDER.email, code: '123456' })
    m.deliverCode.mockResolvedValue(1)
    const r = await post('returns-find', { number: '2624', contact: ORDER.phone })
    expect(location(r)).toBe('/returns?step=code')
    expect(m.setReturnsCookie).toHaveBeenCalledWith('pending', 's1', 'o1')
    m.rows = [[ORDER], [{ n: 3 }]]
    const json = await post('returns-find', { number: '2624', contact: ORDER.phone }, undefined, {
      accept: 'application/json',
    })
    expect(await json.json()).toEqual({
      location: '/returns?step=code',
      status: 'sent',
      sentTo: 'a••••@gmail.com',
      number: 2624,
      itemCount: 3,
    })
  })

  it('step 1 says only not-found for a wrong pair', async () => {
    m.rows = [[ORDER]]
    const r = await post('returns-find', { number: '2624', contact: '9999999999' })
    expect(location(r)).toBe('/returns?error=not-found')
    expect(m.requestCode).not.toHaveBeenCalled()
  })

  it('step 1 sends the signed-in owner straight to the order', async () => {
    m.rows = [[ORDER]]
    m.currentCustomer.mockResolvedValue({ id: 'c1' })
    const r = await post('returns-find', { number: '2624', contact: ORDER.email })
    expect(location(r)).toBe('/returns?order=2624')
  })

  it('step 2 opens the order on a good code and revokes the sign-in session it made', async () => {
    m.cookieOrder.mockResolvedValue('o1')
    m.rows = [[ORDER]]
    m.verifyCode.mockResolvedValue({ ok: true, token: 'sess' })
    const r = await post('returns-verify', { code: '123456' })
    expect(location(r)).toBe('/returns')
    expect(m.revoke).toHaveBeenCalledWith(expect.anything(), 'sess')
    expect(m.setReturnsCookie).toHaveBeenCalledWith('access', 's1', 'o1')
  })

  it('step 2 refuses a wrong code, and a replay once the pending cookie is gone', async () => {
    m.cookieOrder.mockResolvedValue('o1')
    m.rows = [[ORDER]]
    m.verifyCode.mockResolvedValue({ ok: false, reason: 'invalid' })
    const bad = await post('returns-verify', { code: '000000' })
    expect(location(bad)).toBe('/returns?step=code&error=invalid')
    m.cookieOrder.mockResolvedValue(null)
    const replay = await post('returns-verify', { code: '123456' })
    expect(location(replay)).toBe('/returns?step=code&error=gone')
    expect(m.setReturnsCookie).not.toHaveBeenCalled()
  })

  it('resend needs the pending order; leave forgets both cookies', async () => {
    const gone = await post('returns-resend', {})
    expect(location(gone)).toBe('/returns?step=code&error=gone')
    const left = await post('returns-leave', {})
    expect(location(left)).toBe('/returns')
    expect(m.clearReturnsCookie).toHaveBeenCalledWith('access')
    expect(m.clearReturnsCookie).toHaveBeenCalledWith('pending')
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  rows: [] as unknown[][],
  currentCustomer: vi.fn(),
  cookieOrder: vi.fn(),
  setCookie: vi.fn(),
  clearCookie: vi.fn(),
  limited: vi.fn(),
  request: vi.fn(),
  deliver: vi.fn(),
  verify: vi.fn(),
  revoke: vi.fn(),
  sendReturn: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`)
  }),
}))

/** A query builder whose `where` answers the next queued rows. */
const tx = {
  select: () => tx,
  from: () => tx,
  where: async () => m.rows.shift() ?? [],
}

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({ redirect: m.redirect }))
vi.mock('@commerce/config', () => ({ loadEnv: () => ({ SETTINGS_SECRET: 's' }) }))
vi.mock('@commerce/core', () => ({
  deliverLoginCode: m.deliver,
  requestLoginCode: m.request,
  returnLabel: (n: number) => `R-${n}`,
  revokeCustomerSession: m.revoke,
  verifyLoginCode: m.verify,
}))
vi.mock('@commerce/core/registries', () => ({
  registriesForStore: async () => ({ notifications: {} }),
}))
vi.mock('./request-store', () => ({ requestStoreId: async () => 's1' }))
vi.mock('./customer-session', () => ({ currentCustomer: m.currentCustomer }))
vi.mock('./dev-otp', () => ({ devOtpEnabled: () => false, rememberDevOtp: vi.fn() }))
vi.mock('./rate-limit', () => ({ clientIp: () => '1.2.3.4', rateLimited: m.limited }))
vi.mock('./returns-session', () => ({
  returnsCookieOrder: m.cookieOrder,
  setReturnsCookie: m.setCookie,
  clearReturnsCookie: m.clearCookie,
}))
vi.mock('./store-context', () => ({
  inStore: async (_: string, fn: (t: unknown) => unknown) => fn(tx),
}))
vi.mock('./aftercare-submit', () => ({
  sendReturnRequest: m.sendReturn,
  sendExchangeRequest: vi.fn(),
  sendWarrantyClaim: vi.fn(),
}))

const { findReturnsOrderAction, sendReturnsRequestAction, verifyReturnsCodeAction } = await import(
  './returns-actions'
)

const ORDER = {
  id: 'o1',
  number: 2624,
  email: 'aman@gmail.com',
  phone: '9812345678',
  customerId: 'c1',
}
const form = (number: string, contact: string) => {
  const f = new FormData()
  f.set('number', number)
  f.set('contact', contact)
  return f
}
const idle = { status: 'idle' } as const

beforeEach(() => {
  vi.clearAllMocks()
  m.rows = []
  m.currentCustomer.mockResolvedValue(null)
  m.cookieOrder.mockResolvedValue(null)
  m.limited.mockResolvedValue({ ok: true })
  m.request.mockResolvedValue({ ok: true, email: ORDER.email, code: '123456' })
  m.deliver.mockResolvedValue(1)
})

describe('finding the order', () => {
  it('says only "not found" when the phone or email does not match', async () => {
    m.rows = [[ORDER]]
    const r = await findReturnsOrderAction(idle, form('#2624', '9999999999'))
    expect(r).toEqual({ status: 'not-found' })
    expect(m.request).not.toHaveBeenCalled()
  })
  it('stops after too many tries from one address', async () => {
    m.limited.mockResolvedValue({ ok: false })
    expect(await findReturnsOrderAction(idle, form('2624', ORDER.phone))).toEqual({
      status: 'limited',
    })
  })
  it("emails a code to the order's email and remembers the order, masked", async () => {
    m.rows = [[ORDER], [{ n: 3 }]]
    const r = await findReturnsOrderAction(idle, form('2624', '+91 98123 45678'))
    expect(m.request.mock.calls[0]?.[1]).toBe(ORDER.email)
    expect(m.setCookie).toHaveBeenCalledWith('pending', 's1', 'o1')
    expect(r).toEqual({ status: 'sent', sentTo: 'a••••@gmail.com', number: 2624, itemCount: 3 })
  })
  it('lets the signed-in owner skip the code', async () => {
    m.rows = [[ORDER]]
    m.currentCustomer.mockResolvedValue({ id: 'c1' })
    await expect(findReturnsOrderAction(idle, form('2624', ORDER.email))).rejects.toThrow(
      'redirect:/returns?order=2624',
    )
    expect(m.request).not.toHaveBeenCalled()
  })
})

describe('checking the code', () => {
  it('refuses when no code was sent on this browser', async () => {
    expect(await verifyReturnsCodeAction('123456')).toEqual({
      error: 'Your time ran out. Find your order again.',
    })
    expect(m.verify).not.toHaveBeenCalled()
  })
  it('opens the order, not an account session', async () => {
    m.cookieOrder.mockResolvedValue('o1')
    m.rows = [[ORDER]]
    m.verify.mockResolvedValue({ ok: true, token: 'tok', customerId: 'c1', expiresAt: new Date() })
    await expect(verifyReturnsCodeAction('123456')).rejects.toThrow('redirect:/returns')
    expect(m.revoke.mock.calls[0]?.[1]).toBe('tok')
    expect(m.setCookie).toHaveBeenCalledWith('access', 's1', 'o1')
    expect(m.clearCookie).toHaveBeenCalledWith('pending')
  })
  it('passes on a wrong code without opening anything', async () => {
    m.cookieOrder.mockResolvedValue('o1')
    m.rows = [[ORDER]]
    m.verify.mockResolvedValue({ ok: false, reason: 'invalid' })
    const r = await verifyReturnsCodeAction('000000')
    expect(r.error).toMatch(/did not work/)
    expect(m.setCookie).not.toHaveBeenCalled()
  })
})

describe('sending the request', () => {
  const input = {
    orderNumber: 2624,
    kind: 'refund' as const,
    lines: [{ orderLineId: 'l1', quantity: 1 }],
    reason: 'damaged',
    problem: null,
    variantId: null,
    serialNumber: '',
    note: '',
    photos: [],
    videoUrl: null,
  }
  it('refuses a browser that neither signed in nor proved the order', async () => {
    const r = await sendReturnsRequestAction(input)
    expect(r.ok).toBe(false)
    expect(m.sendReturn).not.toHaveBeenCalled()
  })
  it("acts for the cookie's order and answers with the request's label", async () => {
    m.cookieOrder.mockResolvedValue('o1')
    m.sendReturn.mockResolvedValue({ ok: true, number: 14, status: 'requested' })
    const r = await sendReturnsRequestAction(input)
    expect(m.sendReturn.mock.calls[0]?.[1]).toEqual({ customerId: null, orderId: 'o1' })
    expect(r).toEqual({ ok: true, label: 'R-14', status: 'requested' })
  })
})

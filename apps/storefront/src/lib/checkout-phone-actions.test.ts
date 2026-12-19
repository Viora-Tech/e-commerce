import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  checkoutContext: vi.fn(),
  currentCustomer: vi.fn(),
  methods: vi.fn(),
  dev: vi.fn(),
  remember: vi.fn(),
  maySend: vi.fn(),
  mayCheck: vi.fn(),
  request: vi.fn(),
  verify: vi.fn(),
  deliver: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@commerce/config', () => ({ settingsSecret: () => 'secret' }))
vi.mock('@commerce/core', () => ({
  channelPhone: (p: string) => `+91${p}`,
  deliverCustomerCode: m.deliver,
  forgetCheckoutPhone: vi.fn(),
  requestCheckoutCode: m.request,
  verifyCheckoutCode: m.verify,
}))
vi.mock('./checkout-context', () => ({ checkoutContext: m.checkoutContext }))
vi.mock('./customer-session', () => ({ currentCustomer: m.currentCustomer }))
vi.mock('./checkout-phone', () => ({ checkoutPhoneMethods: m.methods }))
vi.mock('./dev-otp', () => ({ devOtpEnabled: m.dev, rememberDevOtp: m.remember }))
vi.mock('./phone-code-limits', () => ({
  maySendPhoneCode: m.maySend,
  mayCheckPhoneCode: m.mayCheck,
}))
vi.mock('./sign-in-methods', () => ({ codeChannelDeps: async () => ({}) }))
vi.mock('./store-context', () => ({
  inStore: async (_: string, fn: (tx: unknown) => unknown) => fn({}),
}))
const { requestCheckoutCodeAction, verifyCheckoutCodeAction } = await import(
  './checkout-phone-actions'
)
const PHONE = '9876543210'

beforeEach(() => {
  vi.resetAllMocks()
  m.checkoutContext.mockResolvedValue({ storeId: 's1', cartId: 'c1' })
  m.currentCustomer.mockResolvedValue(null)
  m.methods.mockResolvedValue(['whatsapp', 'sms'])
  m.dev.mockReturnValue(false)
  m.maySend.mockResolvedValue(true)
  m.mayCheck.mockResolvedValue(true)
  m.request.mockResolvedValue({ ok: true, mobile: PHONE, code: '123456', storeName: 'Waimers' })
  m.deliver.mockResolvedValue(1)
})

describe('asking for a code', () => {
  it('sends on WhatsApp and never returns the code', async () => {
    const r = await requestCheckoutCodeAction(PHONE, 'whatsapp')
    expect(r).toEqual({ kind: 'sent', method: 'whatsapp' })
    expect(m.request.mock.calls[0]?.[1]).toEqual({ cartId: 'c1', phone: PHONE, method: 'whatsapp' })
  })
  it('goes by SMS when WhatsApp refuses, and says so when nothing went', async () => {
    m.deliver.mockResolvedValueOnce(0)
    expect(await requestCheckoutCodeAction(PHONE, 'whatsapp')).toEqual({
      kind: 'sent',
      method: 'sms',
    })
    m.deliver.mockReset().mockRejectedValue(new Error('down'))
    expect(await requestCheckoutCodeAction(PHONE, 'whatsapp')).toEqual({ kind: 'failed' })
  })
  it.each([
    ['the setting is off', () => m.methods.mockResolvedValue([])],
    ['the shopper is signed in', () => m.currentCustomer.mockResolvedValue({ id: 'cus' })],
    ['there is no cart', () => m.checkoutContext.mockResolvedValue(null)],
    ['too many were sent', () => m.maySend.mockResolvedValue(false)],
  ])('sends nothing when %s', async (_, arrange) => {
    arrange()
    expect(await requestCheckoutCodeAction(PHONE, 'whatsapp')).toEqual({ kind: 'failed' })
    expect(m.request).not.toHaveBeenCalled()
    expect(m.deliver).not.toHaveBeenCalled()
  })
  it('says one is on its way when asked too soon', async () => {
    m.request.mockResolvedValue({ ok: false, reason: 'too_soon' })
    expect(await requestCheckoutCodeAction(PHONE, 'sms')).toEqual({ kind: 'wait' })
  })
  it('sends no message in development', async () => {
    m.dev.mockReturnValue(true)
    await requestCheckoutCodeAction(PHONE, 'whatsapp')
    expect(m.deliver).not.toHaveBeenCalled()
    expect(m.remember).toHaveBeenCalledWith('s1', `checkout:${PHONE}`, '123456')
  })
})

describe('checking a code', () => {
  it('says wrong for a wrong or an expired one alike, locked after too many', async () => {
    for (const [reason, shown] of [
      ['invalid', 'wrong'],
      ['expired', 'wrong'],
      ['locked', 'locked'],
    ]) {
      m.verify.mockResolvedValueOnce({ ok: false, reason })
      expect(await verifyCheckoutCodeAction(PHONE, '1')).toEqual({ ok: false, reason: shown })
    }
    m.mayCheck.mockResolvedValue(false)
    m.verify.mockClear()
    expect(await verifyCheckoutCodeAction(PHONE, '1')).toEqual({ ok: false, reason: 'locked' })
    expect(m.verify).not.toHaveBeenCalled()
  })
  it('checks nothing with the setting off', async () => {
    m.methods.mockResolvedValue([])
    expect((await verifyCheckoutCodeAction(PHONE, '123456')).ok).toBe(false)
    expect(m.verify).not.toHaveBeenCalled()
  })
})

import { describe, expect, it } from 'vitest'
import { giftFor, YearRecapSettingsSchema } from './schemas'
import { recapSendProblems } from './send'

const defaults = YearRecapSettingsSchema.parse({})

describe('Year recap settings', () => {
  it('starts off, with nothing chosen to send', () => {
    expect(defaults.enabled).toBe(false)
    expect(defaults.sendOn).toBeNull()
    expect(recapSendProblems(defaults, new Date('2026-12-26T00:00:00Z'))).toEqual([
      'off',
      'no-date',
    ])
  })

  it('needs a channel and a link that has not ended', () => {
    const s = { ...defaults, enabled: true, sendOn: '2026-12-31', email: false, whatsapp: false }
    expect(recapSendProblems(s, new Date('2026-12-26T00:00:00Z'))).toEqual(['no-channel'])
    expect(
      recapSendProblems({ ...s, email: true }, new Date('2027-03-01T00:00:00Z'), 'Asia/Kolkata'),
    ).toEqual(['link-ended'])
  })

  it('gives one-order customers their own gift only when switched on', () => {
    expect(giftFor(defaults, 1).kind).toBe('fixed')
    expect(giftFor(defaults, 3).kind).toBe('percent')
    expect(giftFor({ ...defaults, oneOrderGiftOn: false }, 1).kind).toBe('percent')
  })
})

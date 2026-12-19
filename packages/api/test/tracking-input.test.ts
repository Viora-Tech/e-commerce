import { describe, expect, it } from 'vitest'
import { trackingNumberInput } from '../src/routers/tracking-input'

describe('trackingNumberInput (order 2614)', () => {
  it('takes a long tracking link, and numbers up to 60 characters as before', () => {
    const link = `https://app.rapidshyp.com/t/90775825781?ref=${'a'.repeat(60)}`
    expect(trackingNumberInput.parse(` ${link} `)).toBe(link)
    expect(trackingNumberInput.parse(' AWB123 ')).toBe('AWB123')
    expect(trackingNumberInput.safeParse('1'.repeat(60)).success).toBe(true)
    expect(trackingNumberInput.safeParse('1'.repeat(61)).success).toBe(false)
  })
})

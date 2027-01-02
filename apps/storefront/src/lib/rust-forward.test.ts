import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  RUST_FORWARD_HEADER,
  RUST_HOST_HEADER,
  rustForwardNonce,
  rustForwardToken,
} from './rust-forward'

describe('rust-forward wire values', () => {
  it('keeps the header names apps/storefront-rs/src/platform/forward.rs reads', () => {
    expect(RUST_FORWARD_HEADER).toBe('x-hono-forward')
    expect(RUST_HOST_HEADER).toBe('x-hono-host')
  })

  it('signs `hono-forward|<store>|<host>|<nonce>` as `<nonce>.<base64url hmac>`', () => {
    const f = { storeId: 'store-1', host: 'shop.example', nonce: 'abcDEF123456' }
    const mac = createHmac('sha256', 'secret')
      .update('hono-forward|store-1|shop.example|abcDEF123456')
      .digest('base64url')
    const token = rustForwardToken('secret', f)
    expect(token).toBe(`abcDEF123456.${mac}`)
    expect(rustForwardNonce('secret', f, token)).toBe(f.nonce)
  })
})

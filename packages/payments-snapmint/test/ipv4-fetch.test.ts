import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const seen = vi.hoisted(() => ({ opts: null as Record<string, unknown> | null, body: '' }))

vi.mock('node:https', () => ({
  request: (_url: URL, opts: Record<string, unknown>, onRes: (res: EventEmitter) => void) => {
    seen.opts = opts
    const req = new EventEmitter() as EventEmitter & {
      write: (b: string) => void
      end: () => void
    }
    req.write = (b) => {
      seen.body += b
    }
    req.end = () => {
      const res = Object.assign(new EventEmitter(), {
        statusCode: 403,
        statusMessage: 'Forbidden',
        headers: { server: 'cloudflare' },
      })
      onRes(res)
      res.emit('data', Buffer.from('blocked'))
      res.emit('end')
    }
    return req
  },
}))

const { ipv4Fetch } = await import('../src/ipv4-fetch')

describe('ipv4Fetch (Snapmint Visibility V2 over IPv4, 22 Dec 2026)', () => {
  beforeEach(() => {
    seen.opts = null
    seen.body = ''
  })

  it('connects over IPv4 with the method, headers and body given', async () => {
    const res = await ipv4Fetch('https://apis.snapmint.com/ext/v1/visibility', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Basic x' },
      body: '{"a":1}',
    })
    expect(seen.opts?.family).toBe(4)
    expect(seen.opts?.method).toBe('POST')
    expect(seen.opts?.headers).toMatchObject({
      'content-type': 'application/json',
      authorization: 'Basic x',
      'content-length': '7',
    })
    expect(seen.body).toBe('{"a":1}')
    expect(res.status).toBe(403)
    expect(res.headers.get('server')).toBe('cloudflare')
    expect(await res.text()).toBe('blocked')
  })
})

import { describe, expect, it } from 'vitest'
import { X_POST_CHARS, X_URL_CHARS, xIntentText, xIntentUrl } from '../src/x-intent'

const xLength = (text: string, url?: string) => [...text].length + (url ? X_URL_CHARS + 1 : 0)

describe('xIntentText', () => {
  it('keeps a short caption and adds the hashtags with #', () => {
    expect(xIntentText({ caption: 'New mousepad', hashtags: ['gaming', '#glass'] })).toBe(
      'New mousepad\n\n#gaming #glass',
    )
  })

  it('cuts a long caption so text and a long link fit 280 (a link counts 23)', () => {
    const url = `https://shop.example/products/${'x'.repeat(200)}`
    const text = xIntentText({ caption: 'a'.repeat(400), hashtags: ['gaming'], url })
    expect(xLength(text, url)).toBeLessThanOrEqual(X_POST_CHARS)
    expect(xLength(text, url)).toBe(X_POST_CHARS)
    expect(text).toContain('…\n\n#gaming')
  })

  it('uses the whole 280 when there is no link', () => {
    const text = xIntentText({ caption: 'b'.repeat(300), hashtags: [] })
    expect([...text].length).toBe(X_POST_CHARS)
  })

  it('drops hashtags that would take more than half the room', () => {
    const tags = Array.from({ length: 40 }, (_, i) => `tag${i}longword`)
    const text = xIntentText({ caption: 'Hello', hashtags: tags, url: 'https://a.b/c' })
    expect(xLength(text, 'https://a.b/c')).toBeLessThanOrEqual(X_POST_CHARS)
    expect(text.startsWith('Hello\n\n#tag0longword')).toBe(true)
  })

  it('counts emoji and Hindi by code point', () => {
    const text = xIntentText({ caption: '🔥'.repeat(300), hashtags: [] })
    expect([...text].length).toBe(X_POST_CHARS)
  })

  it('skips duplicate and empty tags', () => {
    expect(xIntentText({ caption: '', hashtags: ['a', '#a', '#'] })).toBe('#a')
  })
})

describe('xIntentUrl', () => {
  it('builds the intent link with text and url', () => {
    const u = new URL(xIntentUrl({ caption: 'Hi', hashtags: ['x'], url: 'https://s.in/p' }))
    expect(u.origin + u.pathname).toBe('https://x.com/intent/post')
    expect(u.searchParams.get('text')).toBe('Hi\n\n#x')
    expect(u.searchParams.get('url')).toBe('https://s.in/p')
  })

  it('leaves url out when there is no link', () => {
    expect(new URL(xIntentUrl({ caption: 'Hi', hashtags: [] })).searchParams.has('url')).toBe(false)
  })
})

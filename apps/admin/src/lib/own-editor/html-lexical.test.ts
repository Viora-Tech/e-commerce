// @vitest-environment jsdom
import { lexicalToHtml } from '@commerce/blocks/lexical-html'
import { describe, expect, it } from 'vitest'
import { htmlToLexical } from './html-lexical'

const round = (html: string) => lexicalToHtml(htmlToLexical(html))

describe('htmlToLexical', () => {
  it('keeps paragraphs, marks and links', () => {
    const html = '<p>Hi <strong>bold</strong> <em>it</em> <a href="https://x.in">link</a></p>'
    const out = round(html)
    expect(out).toContain('<strong>bold</strong>')
    expect(out).toContain('<em>it</em>')
    expect(out).toContain('href="https://x.in"')
  })

  it('keeps headings, lists and quotes', () => {
    const out = round('<h2>Title</h2><ul><li>One</li><li>Two</li></ul><blockquote>Q</blockquote>')
    expect(out).toContain('<h2')
    expect(out).toMatch(/<ul[^>]*>.*One.*Two.*<\/ul>/)
    expect(out).toContain('<blockquote')
  })

  it('puts loose text in a paragraph and reads empty text as an empty document', () => {
    expect(round('plain words')).toContain('<p')
    expect(htmlToLexical('').root.children).toEqual([])
  })
})

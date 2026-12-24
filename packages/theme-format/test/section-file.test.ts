import { describe, expect, it } from 'vitest'
import { parseSectionFile, scopeClass, scopeCss } from '../src'

describe('parseSectionFile', () => {
  it('splits front matter, body and the trailing style', () => {
    const f = parseSectionFile(
      '\uFEFF---\r\nname: Hero\r\nsettings:\r\n  heading: text\r\n---\r\n<h1>{{ heading }}</h1>\r\n\r\n<style>\r\n.h { color: red; }\r\n</style>\r\n',
    )
    expect(f.errors).toEqual([])
    expect(f.schema.settings[0]?.line).toBe(4)
    expect(f.body).toBe('<h1>{{ heading }}</h1>')
    expect(f.style).toBe('.h { color: red; }')
    expect(f.bodyLine).toBe(6)
  })

  it('keeps a <style> in the middle as part of the body', () => {
    const f = parseSectionFile('---\nname: A\n---\n<style>.a{}</style>\n<p>x</p>\n')
    expect(f.style).toBe('')
    expect(f.body).toContain('<style>')
  })

  it('explains a missing opening or closing line', () => {
    expect(parseSectionFile('<p>x</p>').errors[0]?.message).toContain(
      'starts with a line of three dashes',
    )
    expect(parseSectionFile('---\nname: A\n').errors.at(-1)?.message).toContain('never closed')
  })
})

describe('scopeCss', () => {
  it('puts the section class in front of every selector', () => {
    expect(scopeCss('.a, h2 > b:not(.x, .y) { color: red }', 's-hero')).toBe(
      '.s-hero .a,.s-hero h2 > b:not(.x, .y){color: red}',
    )
  })

  it('scopes inside @media and @supports, leaves @keyframes and @font-face alone', () => {
    const out = scopeCss(
      '/* c */ @media (max-width: 48rem) { .a { x: 1 } } @keyframes spin { from { a: 1 } to { a: 2 } } @supports (display: grid) { .b { y: 2 } } @font-face { font-family: X }',
      's-x',
    )
    expect(out).toBe(
      [
        '@media (max-width: 48rem){.s-x .a{x: 1}}',
        '@keyframes spin{from { a: 1 } to { a: 2 }}',
        '@supports (display: grid){.s-x .b{y: 2}}',
        '@font-face{font-family: X}',
      ].join('\n'),
    )
  })

  it('treats :scope, :root, html and body as the section itself', () => {
    expect(scopeCss(':scope { a: 1 } :root { --b: 2 } body.dark .c { d: 3 }', 's-h')).toBe(
      '.s-h{a: 1}\n.s-h{--b: 2}\n.s-h.dark .c{d: 3}',
    )
  })

  it('does not break on braces inside strings', () => {
    expect(scopeCss('.q::before { content: "}" }', 's-h')).toBe('.s-h .q::before{content: "}"}')
  })

  it('names the class after the file', () => {
    expect(scopeClass('sections/product-grid.section')).toBe('s-product-grid')
  })
})

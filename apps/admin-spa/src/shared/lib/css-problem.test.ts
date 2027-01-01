import { describe, expect, it } from 'vitest'
import { cssProblem } from './css-problem'

const section = (css: string) => cssProblem(css, { nested: true })

describe('cssProblem', () => {
  it('finds the missing ; of the Figma frame', () => {
    const css = 'h2 {\n  letter-spacing: -0.02em;\n  text-wrap: balance\n  color: #fff\n}'
    expect(section(css)).toEqual({ line: 3, kind: 'semicolon', near: 'balance' })
  })

  it('takes good CSS, nested or not', () => {
    for (const css of [
      '',
      'color: red',
      'h2 { color: red }',
      'h2 {\n  color: red;\n  &:hover { color: blue }\n  > a::before { content: "a;b{" }\n}',
      '@media (max-width: 40rem) {\n  .a,\n  .b:hover { margin: 0 auto }\n}',
      '/* note:\n a { */\n.a { background: url(data:image/png;base64,AAA=) }',
      '.a {\n  transition:\n    color 0.2s,\n    opacity 0.2s;\n  --x: 1;\n}',
      '.a {\n  background: linear-gradient(\n    to right,\n    red,\n    blue\n  );\n}',
      '@layer base;\n.a { color: red }',
      'a:hover\n b { color: red }',
      'grid-template-areas:\n  "a b"\n  "c d";',
    ])
      expect(section(css), css).toBeNull()
  })

  it('finds a forgotten ; before a nested rule', () => {
    expect(section('.a {\n  color: red\n  h2 { margin: 0 }\n}')).toMatchObject({
      line: 2,
      kind: 'semicolon',
    })
  })

  it('finds a forgotten ; before a line that also lost its :', () => {
    expect(section('h2 {\n  color: red\n  font-size 2rem;\n}')).toEqual({
      line: 2,
      kind: 'semicolon',
      near: 'red',
    })
    expect(section('h2 {\n  color: red;\n  font-size 2rem\n}')).toMatchObject({
      line: 3,
      kind: 'colon',
    })
    for (const css of [
      'a { background: url(x.png)\n  top left / cover; }',
      'a { transition: color 0.2s,\n  opacity 0.2s; }',
      'a { will-change: transform,\n  opacity; }',
      'a { box-shadow: 0 0 1px red,\n  inset 0 0 1px blue; }',
      'a { box-shadow: 0 0 1px red\n  inset; }',
    ])
      expect(section(css), css).toBeNull()
  })

  it('finds braces, quotes, comments, colons, values and plain words', () => {
    expect(section('h2 {\n  color: red;')).toMatchObject({ line: 1, kind: 'unclosed' })
    expect(section('h2 { color: red; }\n}')).toMatchObject({ line: 2, kind: 'extra' })
    expect(section('a { content: "x }')).toMatchObject({ line: 1, kind: 'quote' })
    expect(section('\n/* a')).toMatchObject({ line: 2, kind: 'comment' })
    expect(section('a {\n color red;\n}')).toMatchObject({ line: 2, kind: 'colon', near: 'color' })
    expect(section('a { color: ; }')).toMatchObject({ kind: 'value' })
    expect(section('Shop now and save ten percent')).toMatchObject({ kind: 'text' })
  })

  it('a whole-store box has no element of its own to style', () => {
    expect(cssProblem('color: red;', { nested: false })).toMatchObject({ kind: 'text' })
    expect(cssProblem('body { color: red; }', { nested: false })).toBeNull()
  })
})

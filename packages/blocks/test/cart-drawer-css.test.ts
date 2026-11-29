/** SOURCE OF TRUTH: tests for the Cart drawer's custom CSS scoping — WHAT: `scopedDrawerCss` keeps rules inside `.cu-drawer` and drops what could leave the drawer or the style element / WHY: a merchant's CSS must never restyle or leak from the rest of the storefront */
import { describe, expect, it } from 'vitest'
import { scopedDrawerCss } from '../src/components/cart-upsell/cart-upsell-styles'

describe('scopedDrawerCss', () => {
  it('nests rules under the drawer', () => {
    expect(scopedDrawerCss('h2 { color: red }')).toBe('.cu-drawer{h2 { color: red }}')
  })

  it('is empty for nothing', () => {
    expect(scopedDrawerCss('  ')).toBe('')
  })

  it('cuts at a brace that would close the drawer block', () => {
    expect(scopedDrawerCss('a{color:red}} body{display:none}')).toBe('.cu-drawer{a{color:red}}')
  })

  it('closes blocks left open', () => {
    expect(scopedDrawerCss('a{color:red')).toBe('.cu-drawer{a{color:red}}')
  })

  it('drops imports, url() and anything from a < on', () => {
    const out = scopedDrawerCss(
      '@import "x.css"; a{background:url(https://t.example/p.gif)} </style><script>x</script>',
    )
    expect(out).not.toMatch(/@import|url\(|<|script/i)
  })
})

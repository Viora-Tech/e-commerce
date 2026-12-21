// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { deferThemeScripts } from './liquid-defer'
import {
  FULL_FAMILY_FROM,
  isScriptFontSheet,
  SCRIPT_FONT_ATTR,
  SCRIPT_FONT_SCRIPT,
} from './liquid-script-fonts'

/** SOURCE OF TRUTH: a Japanese, Chinese or Korean fallback font by the page's own characters — WHAT: which stylesheets are parked and what the page asks Google for / WHY: the whole family's list weighs 89 KB on every page for a handful of characters. No network: jsdom loads no stylesheet. */

const SHEET = 'https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700&display=swap'

type Fonts = Window & { __commerceScriptFonts?: (() => void) | undefined }

const asked = () =>
  [...document.head.querySelectorAll<HTMLLinkElement>('link[href]')].map(
    (l) => new URL(l.href).searchParams.get('text') ?? 'everything',
  )

const start = (body: string) => {
  document.head.innerHTML = `<link rel="stylesheet" ${SCRIPT_FONT_ATTR}="${SHEET}">`
  document.body.innerHTML = body
  const win = window as Fonts
  const boot = () => (window as Fonts).__commerceScriptFonts?.()
  win.__commerceScriptFonts = undefined
  new Function('window', SCRIPT_FONT_SCRIPT)(window)
  boot()
}

describe('which stylesheets are parked', () => {
  it('parks a late one for such families alone', () => {
    const late = (href: string) =>
      deferThemeScripts(
        `<link rel="stylesheet" media="print" onload="this.media='all'" href="${href}">`,
      )
    expect(late(SHEET)).toBe(
      `<link rel="stylesheet" ${SCRIPT_FONT_ATTR}="${SHEET.replaceAll('&', '&amp;')}">`,
    )
    expect(late(`${SHEET}&family=Inter`)).toContain('data-theme-promote')
  })

  it('knows the families', () => {
    expect(isScriptFontSheet(SHEET)).toBe(true)
    expect(isScriptFontSheet('https://fonts.googleapis.com/css2?family=Noto+Serif+KR')).toBe(true)
    expect(isScriptFontSheet('https://fonts.googleapis.com/css2?family=Noto+Sans')).toBe(false)
    expect(isScriptFontSheet(`${SHEET}&text=abc`)).toBe(false)
    expect(isScriptFontSheet('/noto-sans-jp.css')).toBe(false)
  })
})

describe('what the page asks for', () => {
  // First: the watchers of earlier tests would answer too, as they share the document.
  it('only the new ones of text that comes later', async () => {
    start('<p>羽</p>')
    document.body.insertAdjacentHTML('beforeend', '<p>羽稲</p>')
    await vi.waitFor(() => expect(asked()).toHaveLength(3))
    expect(asked()[2]).toBe('稲')
  })

  it('its own characters and never those of a script', () => {
    start('<p>WLMOUSE YU 羽 ★</p><input placeholder="検"><script type="x">稲</script>')
    const [latin, own] = asked()
    expect(latin).toContain('A')
    expect(own).toContain('羽')
    expect(own).toContain('検')
    expect(own).toContain('✓')
    expect(own).not.toContain('稲')
    expect(asked()).toHaveLength(2)
  })

  it('the whole family for a shop written in it', () => {
    const many = Array.from({ length: FULL_FAMILY_FROM }, (_, i) => String.fromCharCode(0x4e00 + i))
    start(`<p>${many.join('')}</p>`)
    expect(asked()).toEqual(['everything'])
  })
})

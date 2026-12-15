// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { liquidShim } from './liquid-shim'

/** SOURCE OF TRUTH: starting an imported theme's parked scripts. WHAT they all start, in order, even when the editor drew a section again meanwhile. WHY one script that never loaded kept the theme's reveal from starting, so every heading stayed invisible in Customize. No network: jsdom loads no external file, the tests fire `load` themselves. */

type Booting = Window & {
  __commerceShim?: boolean | undefined
  __commerceBootTheme?: () => Promise<void>
}

const parked = (attrs: string, text = '') =>
  `<script type="text/x-theme-deferred" ${attrs}>${text}</script>`

/** jsdom never loads `src` scripts: say each one that is on the page loaded. */
function loadScripts() {
  for (const script of document.querySelectorAll('script[src]'))
    script.dispatchEvent(new Event('load'))
}

describe("an imported theme's parked scripts", () => {
  const win = window as Booting

  beforeEach(() => {
    document.body.innerHTML = ''
    win.__commerceShim = undefined
    vi.stubGlobal('fetch', vi.fn())
    new Function('window', 'location', liquidShim({ askConsent: false }))(win, window.location)
  })

  it('start in document order', async () => {
    document.body.innerHTML = `<div>${parked('data-theme-src="/a.js"')}${parked('data-theme-src="/b.js"')}</div>`
    const booted = win.__commerceBootTheme?.()
    await vi.waitFor(() => {
      loadScripts()
      expect(document.querySelectorAll('script[src]')).toHaveLength(2)
    })
    await booted
    expect([...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src'))).toEqual(
      ['/a.js', '/b.js'],
    )
  })

  it('skip one whose section was drawn again, and start the rest', async () => {
    document.body.innerHTML = `<section id="old">${parked('data-theme-src="/section.js"')}</section>${parked('data-theme-src="/reveal.js"')}`
    const booted = win.__commerceBootTheme?.()
    document.getElementById('old')?.replaceWith(document.createElement('section'))
    await vi.waitFor(() => {
      loadScripts()
      expect(document.querySelector('script[src="/reveal.js"]')).not.toBeNull()
    })
    await booted
    expect(document.querySelector('script[src="/section.js"]')).toBeNull()
  })
})

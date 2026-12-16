// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { playEntrance } from '../src/entrance'

const animate = vi.fn()

function section(html: string, reduced = false): HTMLElement {
  document.body.innerHTML = html
  window.matchMedia = vi.fn().mockReturnValue({ matches: reduced }) as never
  Element.prototype.animate = animate as never
  return document.body.firstElementChild as HTMLElement
}

afterEach(() => animate.mockReset())

describe('playEntrance', () => {
  it('moves the content inside the section frame, not its background', () => {
    const el = section(
      '<div><div class="section-frame"><img /><div id="content"></div></div></div>',
    )
    playEntrance(el, 'slide-up')
    expect(animate).toHaveBeenCalledTimes(1)
    expect((animate.mock.contexts[0] as HTMLElement).id).toBe('content')
    expect(animate.mock.calls[0]?.[0][0]).toEqual({ opacity: 0, transform: 'translateY(24px)' })
  })

  it("moves a Blocks theme section's content, not the picture behind it", () => {
    const el = section(
      '<div><section data-bk-root=""><div aria-hidden="true"></div><div id="content"></div></section></div>',
    )
    playEntrance(el, 'fade')
    expect((animate.mock.contexts[0] as HTMLElement).id).toBe('content')
  })

  it('does nothing for None, an unknown effect, a missing section or reduced motion', () => {
    const el = section('<div><p></p></div>')
    playEntrance(el, 'none')
    playEntrance(el, 'spin')
    playEntrance(null, 'fade')
    playEntrance(section('<div><p></p></div>', true), 'fade')
    expect(animate).not.toHaveBeenCalled()
  })
})

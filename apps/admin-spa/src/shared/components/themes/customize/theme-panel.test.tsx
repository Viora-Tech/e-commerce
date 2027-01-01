// @vitest-environment jsdom
import {
  DEFAULT_BLOCKS_TOKENS,
  defaultTheme,
  FONT_PAIRINGS,
  schemeFor,
  THEME_FONTS,
  type Theme,
} from '@commerce/core/theme'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { customizeThemeSettingsContent as settings } from '@/data/customize-theme-settings'
import ThemePanel from './theme-panel'

const copy = customizeContent.themePanel
const style = settings.style

function setup(theme: Theme = defaultTheme) {
  const onChange = vi.fn()
  render(<ThemePanel theme={theme} mode="light" onChange={onChange} />)
  return { onChange, user: userEvent.setup() }
}

/** A group's accordion row. */
const row = (name: string) => screen.getByRole('button', { name })
const open = (name: string) => fireEvent.click(row(name))

describe('ThemePanel (Figma "Editor sidebars · Shopify copy", frames 2 to 4)', () => {
  it('lists every group folded, in the frame order, Checkout branding last', () => {
    setup()
    const names = [
      copy.rows.brand,
      copy.colours,
      copy.sharedColours,
      copy.darkMode,
      copy.typography,
      copy.buttons,
      copy.rows.layout,
      copy.rows.cards,
      copy.rows.cart,
      copy.rows.social,
      copy.rows.css,
      copy.themeStyle,
    ]
    for (const name of names) expect(row(name).getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('link', { name: new RegExp(copy.rows.checkout) })).toBeTruthy()
  })

  it('keeps one group open at a time', () => {
    setup()
    open(copy.typography)
    expect(row(copy.typography).getAttribute('aria-expanded')).toBe('true')
    open(copy.buttons)
    expect(row(copy.buttons).getAttribute('aria-expanded')).toBe('true')
    expect(row(copy.typography).getAttribute('aria-expanded')).toBe('false')
  })

  it('names nothing in developer words', () => {
    const { container } = render(
      <ThemePanel theme={defaultTheme} mode="light" onChange={vi.fn()} />,
    )
    expect(container.textContent).not.toMatch(/--[a-z]|token|BRAND/)
  })

  it('asks before a preset replaces the colours, then offers Undo (frame 66)', async () => {
    const { onChange, user } = setup()
    render(<Toaster />)
    open(copy.themeStyle)
    await user.click(screen.getByRole('button', { name: /Bold/ }))
    expect(onChange).not.toHaveBeenCalled()
    await user.click(await screen.findByRole('button', { name: style.apply }))
    expect(onChange.mock.calls[0]?.[0].preset).toBe('bold')
    fireEvent.click(await screen.findByRole('button', { name: style.undo }))
    expect(onChange.mock.calls[1]?.[0]).toEqual(defaultTheme)
  })

  it('shows Logo on dark pages only while dark mode is on (frame 62)', () => {
    const logo = { mediaId: '0198c0de-0000-7000-8000-000000000001', url: 'https://x.test/l.png' }
    const theme = { ...defaultTheme, brand: { ...defaultTheme.brand, logo } }
    const { unmount } = render(
      <ThemePanel
        theme={{ ...theme, darkMode: { ...theme.darkMode, enabled: false } }}
        mode="light"
        onChange={vi.fn()}
      />,
    )
    open(copy.rows.brand)
    expect(screen.queryByText(settings.brand.darkLogo)).toBeNull()
    unmount()
    setup({ ...theme, darkMode: { ...theme.darkMode, enabled: true } })
    open(copy.rows.brand)
    expect(screen.getByText(settings.brand.darkLogo)).toBeTruthy()
    expect(screen.getByText(settings.brand.darkLogoUnset)).toBeTruthy()
  })

  it('saves an @name as the full link (frame 65)', async () => {
    const { onChange, user } = setup()
    open(copy.rows.social)
    await user.click(screen.getByRole('textbox', { name: 'Instagram' }))
    await user.paste('@waimers.in')
    expect(onChange.mock.calls[0]?.[0].social.links).toEqual([
      { platform: 'instagram', url: 'https://www.instagram.com/waimers.in' },
    ])
  })

  it('shows the shared colours with their codes', () => {
    setup()
    open(copy.sharedColours)
    const scheme = schemeFor(defaultTheme, 'light')
    expect(screen.getByLabelText<HTMLInputElement>(copy.hexOf(copy.swatches.brand)).value).toBe(
      scheme.button,
    )
    expect(screen.getByLabelText<HTMLInputElement>(copy.hexOf(copy.swatches.text)).value).toBe(
      scheme.text,
    )
    expect(
      screen.getByRole('button', { name: new RegExp(`^${copy.swatches.buttons}\\s*#`) }),
    ).toBeTruthy()
  })

  it('keeps a typed colour code only once it is a whole colour', () => {
    const { onChange } = setup()
    open(copy.sharedColours)
    const box = screen.getByLabelText(copy.hexOf(copy.swatches.accent))
    fireEvent.change(box, { target: { value: '#12' } })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(box, { target: { value: 'f59e0b' } })
    const next: Theme = onChange.mock.calls[0]?.[0]
    expect(schemeFor(next, 'light').accent).toBe('#F59E0B')
  })

  it('sets the body text size from its number box', () => {
    const { onChange } = setup()
    open(copy.typography)
    const box = screen.getByRole('textbox', { name: copy.bodySize })
    fireEvent.change(box, { target: { value: '18' } })
    expect(onChange.mock.calls[0]?.[0].fonts.bodySizePx).toBe(18)
  })

  it('shows the heading size as a percent and saves the scale', () => {
    const { onChange } = setup()
    open(copy.typography)
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: copy.headingSize })
    expect(box.value).toBe(String(defaultTheme.fonts.headingScale * 100))
    fireEvent.change(box, { target: { value: '120' } })
    expect(onChange.mock.calls[0]?.[0].fonts.headingScale).toBe(1.2)
  })

  it('writes the heading letter spacing without a stray minus or trailing zeros', () => {
    const { onChange } = setup({
      ...defaultTheme,
      fonts: { ...defaultTheme.fonts, headingTracking: -0 },
    })
    open(copy.typography)
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: /letter|spacing/i })
    expect(box.value).toBe('0')
    fireEvent.change(box, { target: { value: '-0.02' } })
    expect(onChange.mock.calls[0]?.[0].fonts.headingTracking).toBe(-0.02)
  })

  it('on a Blocks theme shows one font pair, the Blocks fonts the sections paint with', () => {
    const blocks = {
      ...DEFAULT_BLOCKS_TOKENS,
      headingFont: 'archivo',
      bodyFont: 'figtree',
    } as const
    const { onChange } = setup({ ...defaultTheme, blocks })
    open(copy.typography)
    // Each font is a button opening the font popover (frame 33), named for its role.
    expect(screen.getByRole('button', { name: copy.headingFont })).toBeTruthy()
    expect(screen.getByRole('button', { name: copy.bodyFont })).toBeTruthy()
    const pair = FONT_PAIRINGS.find((p) => p.heading !== 'archivo' || p.body !== 'figtree')
    if (!pair) throw new Error('no pairing')
    const buttons = screen.getAllByRole('button', { pressed: false })
    const button = buttons.find(
      (b) => b.textContent === THEME_FONTS[pair.heading].label + THEME_FONTS[pair.body].label,
    )
    fireEvent.click(button as HTMLElement)
    const next: Theme = onChange.mock.calls[0]?.[0]
    expect(next.blocks?.headingFont).toBe(pair.heading)
    expect(next.blocks?.bodyFont).toBe(pair.body)
    expect(next.fonts.body).toBe(pair.body)
    expect(next.fonts.heading).toBe(defaultTheme.fonts.heading)
  })

  it('switches filled and outline buttons, and sets the corner radius', () => {
    const { onChange } = setup()
    open(copy.buttons)
    fireEvent.click(screen.getByRole('radio', { name: copy.styles.outline }))
    expect(onChange.mock.calls[0]?.[0].buttons.style).toBe('outline')
    fireEvent.change(screen.getByRole('textbox', { name: copy.cornerRadius }), {
      target: { value: '12' },
    })
    expect(onChange.mock.calls[1]?.[0].shape.buttonRadius).toBe(12)
  })

  it('offers reset only once something differs from the preset', () => {
    setup()
    open(copy.themeStyle)
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: style.resetTo('Waimers') }).disabled,
    ).toBe(true)
  })
})

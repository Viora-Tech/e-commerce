// @vitest-environment jsdom
import { defaultTheme, EMI_EMBED, type Theme } from '@commerce/core/theme'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import AppsPanel from './apps-panel'

vi.mock('@/lib/api-client', () => ({ api: {} }))
vi.mock('@/components/pickers/resource-pick-dialog', () => ({ default: () => null }))

const copy = customizeContent.appEmbeds

function setup(theme: Theme = defaultTheme) {
  const onChange = vi.fn()
  render(<AppsPanel installed={['emi-pay-later']} theme={theme} onChange={onChange} />)
  return { onChange, user: userEvent.setup() }
}

describe('App embeds: EMI offers (Figma 1234:163)', () => {
  it('lists the EMI app’s embed off, with one line on what it does and no settings yet', () => {
    setup()
    expect(screen.getByText('EMI offers')).toBeTruthy()
    expect(screen.getByText('Shows the monthly EMI price to shoppers in India.')).toBeTruthy()
    const toggle = screen.getByRole('switch', { name: copy.toggle('EMI offers') })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText('Under the price on product pages')).toBeNull()
    // Two embeds or fewer: no search box.
    expect(screen.queryByRole('textbox', { name: copy.search })).toBeNull()
  })

  it('turns on into the theme, with both places on', async () => {
    const { onChange, user } = setup()
    await user.click(screen.getByRole('switch', { name: copy.toggle('EMI offers') }))
    expect(onChange.mock.calls[0]?.[0].appEmbeds[EMI_EMBED]).toEqual({
      enabled: true,
      settings: { underPrice: true, onCards: true },
    })
  })

  it('shows its two places once on', () => {
    setup({
      ...defaultTheme,
      appEmbeds: { [EMI_EMBED]: { enabled: true, settings: { onCards: false } } },
    })
    // Two Show / Hide choices (the editor's field overrides add their labels).
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('value') ?? r.textContent)).toHaveLength(4)
  })
})

// @vitest-environment jsdom

import { defaultTheme, schemeFor } from '@commerce/core/theme'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { PreviewModeContext, ThemePreviewContext } from '@/lib/customize-theme-context'
import BackgroundField from './background-field'

vi.mock('@/components/media/media-pick-dialog', () => ({ default: () => null }))

const copy = customizeContent.settingsControls
const picture = { url: 'https://cdn.x/desk.webp', alt: 'Desk' }
let style: Record<string, unknown> = {}

function Harness({ start }: { start: Record<string, unknown> }) {
  const [value, setValue] = useState(start)
  style = value
  return (
    <BackgroundField
      colour={String(value.backgroundColor)}
      image={value.backgroundImage as typeof picture}
      overlay={Number(value.overlayOpacity)}
      maxOverlay={90}
      onPatch={(patch) => setValue((v) => ({ ...v, ...patch }))}
    />
  )
}

const THEME = { ...defaultTheme, darkMode: { ...defaultTheme.darkMode, enabled: true } }

function inMode(mode: 'light' | 'dark', start: Record<string, unknown>) {
  return render(
    <ThemePreviewContext.Provider value={THEME}>
      <PreviewModeContext.Provider value={mode}>
        <Harness start={start} />
      </PreviewModeContext.Provider>
    </ThemePreviewContext.Provider>,
  )
}

const segment = (name: string) => screen.getByRole('radio', { name })

describe('BackgroundField', () => {
  it('opens on what is saved, and None takes it off but remembers it', async () => {
    const user = userEvent.setup()
    render(
      <Harness start={{ backgroundColor: '', backgroundImage: picture, overlayOpacity: 40 }} />,
    )
    expect(segment(copy.backgroundImage).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(copy.overlay)).toBeDefined()

    await user.click(segment(copy.noBackground))
    expect(style).toMatchObject({ backgroundColor: '', backgroundImage: { url: '', alt: '' } })
    expect(screen.queryByText(copy.overlay)).toBeNull()

    await user.click(segment(copy.backgroundImage))
    expect(style.backgroundImage).toEqual(picture)
  })

  it('keeps a theme colour by name and a typed colour as its code', async () => {
    const user = userEvent.setup()
    render(
      <Harness
        start={{ backgroundColor: 'ink', backgroundImage: { url: '' }, overlayOpacity: 0 }}
      />,
    )
    expect(segment(copy.backgroundTokens.ink).getAttribute('aria-checked')).toBe('true')
    await user.click(segment(copy.backgroundTokens.brand))
    expect(style.backgroundColor).toBe('brand')

    const box = screen.getByRole('textbox')
    await user.clear(box)
    await user.type(box, '#112233')
    expect(style.backgroundColor).toBe('#112233')
  })

  it('shows no colour until one is chosen, then the one the canvas draws', async () => {
    const user = userEvent.setup()
    const none = { backgroundColor: '', backgroundImage: { url: '' }, overlayOpacity: 0 }
    inMode('dark', none)
    await user.click(segment(copy.backgroundColour))
    const box = screen.getByRole('textbox') as HTMLInputElement
    expect(box.value).toBe('')
    expect(style.backgroundColor).toBe('')

    // A theme colour reads as the dark page paints it.
    await user.click(segment(copy.backgroundTokens.background))
    expect(style.backgroundColor).toBe('background')
    expect(box.value).toBe(schemeFor(THEME, 'dark').background.toUpperCase())
    expect(box.value).not.toBe(schemeFor(THEME, 'light').background.toUpperCase())
  })
})

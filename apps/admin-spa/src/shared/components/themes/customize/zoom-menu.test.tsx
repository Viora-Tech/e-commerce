// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CanvasZoomContext } from '@/lib/customize-zoom'
import ZoomMenu from './zoom-menu'

afterEach(cleanup)

const renderMenu = () => {
  const spies = { setMode: vi.fn(), setWidth: vi.fn(), onDevice: vi.fn() }
  render(
    <CanvasZoomContext.Provider
      value={{ zoom: 1, mode: 1, devicePx: 1440, setMode: spies.setMode, setWidth: spies.setWidth }}
    >
      <ZoomMenu onDevice={spies.onDevice} />
    </CanvasZoomContext.Provider>,
  )
  const trigger = screen.getByRole('button')
  fireEvent.click(trigger)
  return { trigger, ...spies }
}

describe('ZoomMenu', () => {
  it('shows the width and zoom, with a tick on the current one of each list', async () => {
    const { trigger } = renderMenu()
    expect(trigger.textContent).toBe('1440 · 100 %')
    const rows = await screen.findAllByRole('menuitemradio')
    const checked = rows.filter((r) => r.getAttribute('aria-checked') === 'true')
    expect(checked.map((r) => r.textContent)).toEqual(['100 %', '1440 · Desktop'])
  })

  it('lays the page out at a picked width and switches to its device', async () => {
    const { setWidth, onDevice } = renderMenu()
    fireEvent.click(await screen.findByRole('menuitemradio', { name: '1024 · Tablet' }))
    expect(setWidth).toHaveBeenCalledWith({ px: 1024, device: 'tablet' })
    expect(onDevice).toHaveBeenCalledWith('tablet')
  })

  it('goes back to Fit to window', async () => {
    const { setMode } = renderMenu()
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Fit to window/ }))
    expect(setMode).toHaveBeenCalledWith('fit')
  })
})

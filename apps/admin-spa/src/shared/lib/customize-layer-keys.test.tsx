// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { handleLayerKeys } from './customize-layer-keys'

it('moves between rows with Up and Down, opens with Right and closes with Left (frame 78)', async () => {
  const user = userEvent.setup()
  const toggle = vi.fn()
  const row = (name: string, open?: boolean) => (
    <div data-layer-row="">
      {open === undefined ? null : (
        <button
          type="button"
          data-layer-toggle=""
          aria-expanded={open}
          onClick={() => toggle(name)}
        >
          toggle
        </button>
      )}
      <button type="button" data-layer-select="">
        {name}
      </button>
    </div>
  )
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: as the Layers list does.
    <div onKeyDown={handleLayerKeys}>
      {row('Header', true)}
      {row('Hero', false)}
      {row('Text')}
    </div>,
  )
  const focused = () => document.activeElement?.textContent
  screen.getByText('Header').focus()
  await user.keyboard('{ArrowUp}')
  expect(focused()).toBe('Header')
  await user.keyboard('{ArrowRight}')
  expect(toggle).not.toHaveBeenCalled()
  await user.keyboard('{ArrowLeft}')
  expect(toggle).toHaveBeenLastCalledWith('Header')
  await user.keyboard('{ArrowDown}')
  expect(focused()).toBe('Hero')
  await user.keyboard('{ArrowRight}')
  expect(toggle).toHaveBeenLastCalledWith('Hero')
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowLeft}')
  expect(focused()).toBe('Text')
  expect(toggle).toHaveBeenCalledTimes(2)
  await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
  expect(focused()).toBe('Text')
})

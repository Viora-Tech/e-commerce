// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requestFieldFocus } from '@/lib/customize-canvas-events'
import InspectorFields from './inspector-fields'

const SETTINGS = { type: 'object', objectFields: { spacing: {}, advanced: {} } }

const puck = {
  selectedItem: { type: 'Hero', props: { id: 'hero-1' } } as { type: string } | null,
  config: {
    components: {
      Hero: { fields: { settings: SETTINGS, heading: { type: 'text' } } },
      BlocksButton: {
        fields: { label: { type: 'text' }, caps: { type: 'radio' }, glow: { type: 'radio' } },
      },
      RichText: { fields: { text: { type: 'textarea' } } },
      BlocksFaq: {
        fields: {
          gap: { type: 'number', section: 'Layout' },
          backgroundImage: { type: 'object', section: 'Appearance', box: 'background' },
          overlay: { type: 'number', section: 'Appearance', box: 'background' },
          colours: { type: 'object', section: 'Appearance' },
          entranceAnimation: { type: 'select', section: 'Appearance', box: 'animation' },
          paddingTop: { type: 'number', section: 'Padding', box: 'padding' },
          paddingBottom: { type: 'number', section: 'Padding', box: 'padding' },
        },
      },
    },
  },
}
vi.mock('@/lib/selected-block', async (original) => ({
  ...(await original<typeof import('@/lib/selected-block')>()),
  useSelectedBlock: () => ({ selected: puck.selectedItem, components: puck.config.components }),
}))

vi.mock('./panels/block-panel', () => ({
  default: ({ type, fields }: { type: string; fields: Record<string, unknown> }) => (
    <p>
      {type} panel: {Object.keys(fields).join(', ')}
    </p>
  ),
}))

vi.mock('./section-box-field', () => ({
  default: ({ box }: { box: string }) => <p data-testid="field">[{box}]</p>,
}))

// Puck hands the override its rendered fields keyed by field name.
function draw(names: string[]) {
  const fields = Object.fromEntries(
    names.map((name) => [
      name,
      <p key={name} data-testid="field">
        {name}
      </p>,
    ]),
  )
  render(<InspectorFields fields={fields} />)
  return screen.queryAllByTestId('field').map((el) => el.textContent)
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.animate = vi.fn()
  window.matchMedia = vi.fn(() => ({ matches: true })) as never
  puck.selectedItem = { type: 'Hero', props: { id: 'hero-1' } } as never
  window.localStorage.clear()
})

describe('InspectorFields', () => {
  it("draws the section's own fields first, then the shared settings (Figma 1229:163)", () => {
    expect(draw(['settings', 'heading'])).toEqual(['heading', 'settings'])
  })

  it('draws every field of a section with no shared settings, with no card around them', () => {
    puck.selectedItem = { type: 'RichText', props: { id: 'text-1' } } as never
    expect(draw(['text'])).toEqual(['text'])
    expect(screen.queryByRole('button')).toBeNull()
  })

  it("draws one control for a Blocks section's background, animation and padding", () => {
    puck.selectedItem = { type: 'BlocksFaq', props: { id: 'faq-1' } } as never
    const names = ['gap', 'backgroundImage', 'overlay', 'colours']
    expect(draw([...names, 'entranceAnimation', 'paddingTop', 'paddingBottom'])).toEqual([
      'gap',
      '[background]',
      'colours',
      '[animation]',
      '[padding]',
    ])
  })

  it("starts with a block's own short panel, the rest folded under More settings", async () => {
    puck.selectedItem = { type: 'BlocksButton', props: { id: 'button-1' } } as never
    expect(draw(['label', 'caps', 'glow'])).toEqual([])
    expect(screen.getByText('BlocksButton panel: label, caps, glow')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'More settings' }))
    expect(screen.getAllByTestId('field').map((el) => el.textContent)).toEqual(['caps', 'glow'])
  })

  it('opens More settings for a canvas click on a field inside it', async () => {
    puck.selectedItem = { type: 'BlocksButton', props: { id: 'button-1' } } as never
    draw(['label', 'caps'])
    await act(async () =>
      requestFieldFocus({ blockId: 'button-1', field: 'caps', focus: false, pickImage: false }),
    )
    expect(screen.getByTestId('field').textContent).toBe('caps')
  })

  it('folds a titled group, remembers it for the type, and opens it for a canvas click', async () => {
    puck.selectedItem = { type: 'BlocksFaq', props: { id: 'faq-1' } } as never
    draw(['gap', 'colours'])
    await userEvent.click(screen.getByRole('button', { name: 'Layout' }))
    expect(screen.queryByText('gap')).toBeNull()
    cleanup()
    expect(draw(['gap', 'colours'])).toEqual(['colours'])
    act(() => requestFieldFocus({ blockId: 'faq-1', field: 'gap', focus: false, pickImage: false }))
    expect(screen.getByText('gap')).toBeTruthy()
  })
})

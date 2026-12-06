// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import InspectorFields from './inspector-fields'

const SETTINGS = { type: 'object', objectFields: { spacing: {}, advanced: {} } }

const puck = {
  selectedItem: { type: 'Hero', props: { id: 'hero-1' } } as { type: string } | null,
  config: {
    components: {
      Hero: { fields: { settings: SETTINGS, heading: { type: 'text' } } },
      RichText: { fields: { text: { type: 'textarea' } } },
    },
  },
}
vi.mock('@/lib/customize-puck', async (original) => ({
  ...(await original<typeof import('@/lib/customize-puck')>()),
  useCustomizePuck: (select: (s: typeof puck) => unknown) => select(puck),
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
  puck.selectedItem = { type: 'Hero', props: { id: 'hero-1' } } as never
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
})

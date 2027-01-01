// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import SectionInspector from './section-inspector'

const copy = customizeContent.inspector
const panels = customizeContent.panels

const SETTINGS = { type: 'object', objectFields: { spacing: {}, advanced: {} } }

type Selected = { type: string; props: Record<string, unknown> } | null

// A Puck store: one plain section, one with Advanced settings, one with no fields, and the
// product page's main section (which can't be removed).
const dispatch = vi.fn()
const puck = {
  dispatch,
  selectedItem: null as Selected,
  config: {
    components: {
      RichText: { label: 'Rich text', fields: { text: { type: 'textarea' } } },
      Hero: { label: 'Hero', fields: { heading: { type: 'text' }, settings: SETTINGS } },
      KitColumns: { label: 'Columns', fields: { content: { type: 'slot', itemLabel: 'Column' } } },
      BlocksGroup: { label: 'Group', fields: { gap: { type: 'number' } } },
      Divider: { label: 'Divider', fields: {} },
      MainProduct: { label: 'Product information', fields: { gallery: { type: 'radio' } } },
    },
  },
  appState: {
    data: {
      root: { props: {} },
      content: [
        { type: 'RichText', props: { id: 'text-1' } },
        { type: 'Hero', props: { id: 'hero-1' } },
        {
          type: 'KitColumns',
          props: { id: 'columns-1', content: [{ type: 'BlocksGroup', props: { id: 'group-1' } }] },
        },
      ],
      zones: {},
    },
  },
}
vi.mock('@/lib/customize-puck', async (original) => ({
  ...(await original<typeof import('@/lib/customize-puck')>()),
  useCustomizePuck: (select: (s: typeof puck) => unknown) => select(puck),
}))
// Puck draws the fields; the stub only marks where.
vi.mock('@puckeditor/core', async (original) => {
  const actual = await original<typeof import('@puckeditor/core')>()
  const Fields = () => <div data-testid="fields" />
  return { ...actual, Puck: { ...actual.Puck, Fields } }
})
const ai = vi.hoisted(() => ({ requestAskAi: vi.fn() }))
vi.mock('@/lib/customize-canvas-events', async (original) => ({
  ...(await original<typeof import('@/lib/customize-canvas-events')>()),
  requestAskAi: ai.requestAskAi,
}))
vi.mock('motion/react', async (original) => ({
  ...(await original<typeof import('motion/react')>()),
  useReducedMotion: () => true,
}))
const motion = vi.hoisted(() => ({ deleteWithCollapse: vi.fn() }))
vi.mock('@/lib/customize-canvas-motion', () => motion)

function setup(selected: Selected) {
  puck.selectedItem = selected
  render(<SectionInspector page="Home page" />)
  return userEvent.setup()
}

beforeEach(() => {
  dispatch.mockClear()
  motion.deleteWithCollapse.mockClear()
})

describe('SectionInspector', () => {
  it('says how to pick a section when nothing is selected (theme settings live in the rail)', () => {
    setup(null)
    const empty = customizeContent.inspectorEmpty
    expect(screen.getByRole('region', { name: empty.title })).toBeTruthy()
    expect(screen.getByText(empty.body)).toBeTruthy()
    expect(screen.queryByRole('region', { name: panels.theme })).toBeNull()
  })

  it('names the selected section, by its merchant-given name when it has one', () => {
    setup({ type: 'RichText', props: { id: 'text-1', _name: 'Shipping note' } })
    expect(screen.getByRole('heading', { name: 'Shipping note' })).toBeTruthy()
    expect(screen.getByRole('region', { name: copy.label })).toBeTruthy()
  })

  it('names the section in one head row, where it sits and what it is in its tooltip', () => {
    setup({ type: 'Hero', props: { id: 'hero-1' } })
    const name = screen.getByRole('heading', { name: 'Hero' })
    expect(name.parentElement?.getAttribute('title')).toBe(
      `${copy.context.template('Home page')} · ${customizeContent.addSection.descriptions.Hero}`,
    )
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByTestId('fields')).toBeTruthy()
  })

  it('names a block by its place and goes back to what holds it (frames 92 to 95)', async () => {
    const user = setup({ type: 'BlocksGroup', props: { id: 'group-1' } })
    const name = screen.getByRole('heading', { name: 'Column 1' })
    expect(name.parentElement?.getAttribute('title')).toContain('Column 1 in Columns')
    await user.click(screen.getByRole('button', { name: 'Back to Columns' }))
    expect(dispatch).toHaveBeenCalledWith({
      type: 'setUi',
      ui: { itemSelector: { index: 2, zone: 'root:default-zone' } },
    })
  })

  it('closes the panel with ×', async () => {
    const user = setup({ type: 'Hero', props: { id: 'hero-1' } })
    await user.click(screen.getByRole('button', { name: copy.close }))
    expect(dispatch).toHaveBeenCalledWith({ type: 'setUi', ui: { itemSelector: null } })
  })

  it('offers Ask for changes, Duplicate and Hide in the ⋯ menu', async () => {
    const user = setup({ type: 'Hero', props: { id: 'hero-1' } })
    await user.click(screen.getByRole('button', { name: copy.more('Hero') }))
    await user.click(await screen.findByRole('menuitem', { name: copy.duplicate }))
    expect(dispatch).toHaveBeenCalledWith({
      type: 'duplicate',
      sourceIndex: 1,
      sourceZone: 'root:default-zone',
    })
    await user.click(screen.getByRole('button', { name: copy.more('Hero') }))
    await user.click(await screen.findByRole('menuitem', { name: copy.askForChanges }))
    expect(ai.requestAskAi).toHaveBeenCalledWith({ blockId: 'hero-1', label: 'Hero' })
  })

  it('says so when a section has no settings', () => {
    setup({ type: 'Divider', props: { id: 'divider-1' } })
    expect(screen.getByText(copy.emptyFields)).toBeTruthy()
    expect(screen.queryByTestId('fields')).toBeNull()
  })

  it('removes the selected section where it sits', async () => {
    const user = setup({ type: 'Hero', props: { id: 'hero-1' } })
    const remove = screen.getByRole('button', { name: copy.remove('Hero') })
    expect(remove.textContent).toBe(copy.removeSection)
    await user.click(remove)
    expect(motion.deleteWithCollapse).toHaveBeenCalledWith(
      dispatch,
      { zone: 'root:default-zone', index: 1 },
      null,
      true,
    )
  })

  it("offers no remove for the page's main section", () => {
    setup({ type: 'MainProduct', props: { id: 'main-1' } })
    expect(screen.queryByRole('button', { name: copy.remove('Product information') })).toBeNull()
  })
})

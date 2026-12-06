// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { themeImportContent } from '@/data/theme-import'
import { ImportedThemeContext } from '@/lib/customize-theme-context'
import type { ImportedTheme } from '@/lib/imported-sections'
import AddPicker from './add-picker'

const copy = customizeContent.addSection
const imported = themeImportContent.addPanel

const dispatch = vi.fn()
const puck = {
  dispatch,
  appState: { data: { root: { props: {} }, content: [], zones: {} } },
  config: {
    components: { Hero: { label: 'Hero' }, RichText: { label: 'Rich text' } },
    categories: {},
  },
}
vi.mock('@/lib/customize-puck', async (original) => ({
  ...(await original<typeof import('@/lib/customize-puck')>()),
  useCustomizePuck: (select: (s: typeof puck) => unknown) => select(puck),
}))
vi.mock('@/lib/customize-my-sections', () => ({
  useMySections: () => ({ status: 'ready', items: [] }),
  deleteMySection: vi.fn(),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const THEME: ImportedTheme = {
  schemaLocale: {},
  blockSchemas: {},
  schemas: {
    'zd-marquee': {
      name: 'Marquee strip',
      settings: [{ type: 'text', id: 'text', default: 'Free shipping' }],
      presets: [{ name: 'Marquee strip' }],
    },
    header: { name: 'Header' },
    'zd-announcement': {
      name: 'Announcement',
      presets: [{ name: 'Announcement' }],
      enabled_on: { groups: ['header'] },
    },
  },
}

function setup(theme: ImportedTheme | null, props: { group?: 'header' | null } = {}) {
  render(
    <ImportedThemeContext.Provider value={theme}>
      <AddPicker
        mode="section"
        zone="root:default-zone"
        group={props.group ?? null}
        index={1}
        count={3}
        onDone={vi.fn()}
      />
    </ImportedThemeContext.Provider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  dispatch.mockClear()
  toast.success.mockClear()
})

/** A row by its name; null when the list doesn't show it. */
const findRow = (label: string) => screen.queryByRole('button', { name: copy.addNamed(label) })

describe('AddPicker: imported Shopify sections', () => {
  it('lists the theme own sections first, open, apart from the library', () => {
    setup(THEME)
    expect(screen.getByRole('button', { name: imported.title })).toBeTruthy()
    expect(findRow('Marquee strip')).toBeTruthy()
    // Sections without a preset are the theme's to place, not the merchant's to add.
    expect(findRow('Header')).toBeNull()
    // The library is still there, in its own (folded) groups.
    expect(
      screen.getByRole('button', { name: customizeContent.addSection.groups.text }),
    ).toBeTruthy()
  })

  it('has no such group for one of our own themes', () => {
    setup(null)
    expect(screen.queryByRole('button', { name: imported.title })).toBeNull()
  })

  it('offers in a group only the sections the schema lets in, as Shopify does', () => {
    setup(THEME, { group: 'header' })
    expect(findRow('Announcement')).toBeTruthy()
    // No enabled_on / disabled_on: allowed everywhere, header group included.
    expect(findRow('Marquee strip')).toBeTruthy()
  })

  it('keeps a group-only section out of a template', () => {
    setup(THEME)
    expect(findRow('Announcement')).toBeNull()
  })

  it('adds the section from its preset where the "+" was clicked', async () => {
    const user = setup(THEME)
    await user.click(findRow('Marquee strip') as HTMLElement)
    const [insert, replace, select] = dispatch.mock.calls.map(([action]) => action)
    expect(insert).toMatchObject({
      type: 'insert',
      componentType: 'LiquidSection',
      destinationIndex: 1,
      destinationZone: 'root:default-zone',
    })
    expect(replace.data.props).toMatchObject({
      sectionType: 'zd-marquee',
      _name: 'Marquee strip',
      text: 'Free shipping',
    })
    // A fresh id, so a second copy never shares element ids with the first.
    expect(replace.data.props.id).toBe(insert.id)
    expect(replace.data.props.id).not.toBe('LiquidSection-zd-marquee')
    expect(select.type).toBe('setUi')
    expect(toast.success).toHaveBeenCalledWith(imported.added('Marquee strip'))
  })

  it('searches the library and the imported group together, file names included', async () => {
    const user = setup(THEME)
    const search = screen.getByRole('searchbox', { name: copy.search })
    await user.type(search, 'zd-marq')
    expect(findRow('Marquee strip')).toBeTruthy()
    expect(findRow('Rich text')).toBeNull()
    expect(screen.queryByText(copy.empty)).toBeNull()
    await user.clear(search)
    await user.type(search, 'rich')
    expect(screen.queryByRole('button', { name: imported.title })).toBeNull()
    expect(findRow('Rich text')).toBeTruthy()
  })
})

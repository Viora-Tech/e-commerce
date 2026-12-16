// @vitest-environment jsdom
import type { CustomSection } from '@commerce/core/theme'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { ThemePacksContext } from '@/lib/customize-theme-context'
import AddPicker from './add-picker'

const copy = customizeContent.addSection
const G = copy.groups

// A Puck store with a few labelled sections, a slot block and one app block.
const dispatch = vi.fn()
const puck = {
  dispatch,
  appState: {
    data: { root: { props: {} }, content: [] as unknown[], zones: {} as Record<string, unknown> },
  },
  config: {
    components: {
      Hero: { label: 'Hero', defaultProps: { slides: [{ heading: 'Hi', layout: 'full_bleed' }] } },
      RichText: { label: 'Rich text' },
      AnnouncementBar: { label: 'Announcement bar' },
      Heading: { label: 'Heading' },
      Text: { label: 'Text' },
      Columns: { label: 'Columns', fields: { columns: { type: 'array' } } },
      ReviewsWidget: { label: 'Product reviews' },
    },
    categories: { apps: { components: ['ReviewsWidget'] } },
    appBlockOwners: { ReviewsWidget: { appName: 'Reviews' } },
  },
}
vi.mock('@/lib/customize-puck', async (original) => ({
  ...(await original<typeof import('@/lib/customize-puck')>()),
  useCustomizePuck: (select: (s: typeof puck) => unknown) => select(puck),
}))
vi.mock('@commerce/blocks/puck', async (original) => ({
  ...(await original<typeof import('@commerce/blocks/puck')>()),
  APPS_CATEGORY: 'apps',
}))
const saved = vi.hoisted(() => ({
  state: { status: 'ready', items: [] as CustomSection[] },
}))
const mine = vi.hoisted(() => ({ rename: vi.fn(), remove: vi.fn() }))
vi.mock('@/lib/customize-my-sections', () => ({
  useMySections: () => saved.state,
  deleteMySection: mine.remove,
  renameMySection: mine.rename,
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const BANNER = {
  id: 's1',
  name: 'Sale banner',
  thumbnail: null,
  createdAt: '2026-10-01T10:00:00.000Z',
  block: { type: 'Hero', props: { id: 'old-id', heading: 'Sale' } },
} as unknown as CustomSection

function setup(props: Partial<Parameters<typeof AddPicker>[0]> = {}) {
  const onDone = vi.fn()
  render(
    <AddPicker
      mode="section"
      zone="root:default-zone"
      group={null}
      index={1}
      count={3}
      onDone={onDone}
      {...props}
    />,
  )
  return { onDone, user: userEvent.setup() }
}

/** A row by its name; null when the list doesn't show it. */
const findRow = (label: string) => screen.queryByRole('button', { name: copy.addNamed(label) })

function row(label: string): HTMLElement {
  const found = findRow(label)
  if (!found) throw new Error(`No "${label}" row`)
  return found
}

const category = (title: string) => screen.getByRole('button', { name: title })

beforeEach(() => {
  dispatch.mockClear()
  toast.success.mockClear()
  saved.state = { status: 'ready', items: [] }
  puck.appState.data.content = []
})

describe('AddPicker (Figma 1231:163)', () => {
  it('opens the first category only; the others fold out from their heading', async () => {
    const { user } = setup({ index: 0 })
    expect(category(G.hero).getAttribute('aria-expanded')).toBe('true')
    expect(row('Hero')).toBeTruthy()
    expect(findRow('Rich text')).toBeNull()
    await user.click(category(G.text))
    expect(row('Rich text')).toBeTruthy()
    await user.click(category(G.text))
    expect(findRow('Rich text')).toBeNull()
  })

  it('lists short groups, the one likely wanted at the "+" first (Figma 1231:163)', () => {
    setup({ index: 0 })
    const titles = screen
      .getAllByRole('button', { expanded: false })
      .concat(screen.getAllByRole('button', { expanded: true }))
      .map((b) => b.getAttribute('aria-label'))
    expect(titles).toContain(G.new)
    expect(titles).not.toContain('Banners')
    expect(screen.getAllByRole('button', { expanded: true })[0]?.getAttribute('aria-label')).toBe(
      G.hero,
    )
  })

  it('opens what is new further down a page', () => {
    setup({ index: 2 })
    expect(category(G.new).getAttribute('aria-expanded')).toBe('true')
    expect(category(G.hero).getAttribute('aria-expanded')).toBe('false')
  })

  it('names sections in sentence case, never in capitals', () => {
    setup({ index: 0 })
    expect(row('Hero').textContent).toBe('Hero')
    expect(row('Hero').className).not.toMatch(/uppercase/)
  })

  it('adds a clicked section where the "+" was clicked and selects it', async () => {
    const { onDone, user } = setup()
    await user.click(category(G.text))
    await user.click(row('Rich text'))
    expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
      {
        type: 'insert',
        componentType: 'RichText',
        destinationIndex: 1,
        destinationZone: 'root:default-zone',
      },
      { type: 'setUi', ui: { itemSelector: { index: 1, zone: 'root:default-zone' } } },
    ])
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('keeps the insert index inside the zone', async () => {
    const { user } = setup({ index: 9, count: 3 })
    await user.click(category(G.hero))
    await user.click(row('Hero'))
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ destinationIndex: 3 })
  })

  it('moves with the arrow keys and adds with Enter', async () => {
    const { user } = setup({ index: 0 })
    const search = screen.getByRole('searchbox', { name: copy.search })
    await user.click(search)
    // Row 1 is the Hero heading, row 2 its first section.
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ type: 'insert', componentType: 'Hero' })
  })

  it('shows the row under the pointer, then the arrow keys, in a side card (frame 86)', async () => {
    const { user } = setup({ index: 0 })
    expect(screen.queryByRole('complementary')).toBeNull()
    await user.click(category(G.text))
    await user.hover(row('Rich text'))
    expect(screen.getByRole('complementary', { name: 'Rich text' }).textContent).toContain(
      copy.descriptions.RichText,
    )
    await user.hover(row('Hero'))
    await user.keyboard('{ArrowUp}{ArrowDown}')
    expect(screen.getByRole('complementary', { name: 'Hero' })).toBeTruthy()
  })

  it('adds a section in a style picked in the preview', async () => {
    const { onDone, user } = setup({ index: 0 })
    await user.hover(row('Hero'))
    await user.click(screen.getByRole('button', { name: copy.preview.style('Split') }))
    const [insert, replace] = dispatch.mock.calls.map(([action]) => action)
    expect(insert).toMatchObject({ type: 'insert', componentType: 'Hero', destinationIndex: 0 })
    expect(replace.data.props.slides).toEqual([
      expect.objectContaining({ heading: 'Hi', layout: 'split', splitMediaPosition: 'right' }),
    ])
    expect(onDone).toHaveBeenCalledTimes(1)
    // The editor's own defaults are left as they were.
    expect(puck.config.components.Hero.defaultProps.slides[0]?.layout).toBe('full_bleed')
  })

  it('searches names and descriptions across folded categories', async () => {
    const { user } = setup()
    const search = screen.getByRole('searchbox', { name: copy.search })
    await user.type(search, 'formatted text')
    expect(row('Rich text')).toBeTruthy()
    expect(findRow('Hero')).toBeNull()
    await user.clear(search)
    await user.type(search, 'zzzz')
    expect(screen.getByText(copy.empty)).toBeTruthy()
  })

  it("offers only a group's own sections in a header or footer, and says where it goes", () => {
    setup({ group: 'header', zone: 'header-zone', index: 0, count: 0 })
    expect(row('Announcement bar')).toBeTruthy()
    expect(findRow('Hero')).toBeNull()
    expect(screen.queryByRole('tab', { name: copy.tabs.saved })).toBeNull()
    expect(screen.getByText(copy.lands.first(copy.lands.where.header))).toBeTruthy()
  })

  it('says which section the new one goes after', () => {
    puck.appState.data.content = [{ type: 'RichText', props: { id: 'r1', _name: 'Trust strip' } }]
    setup({ index: 1, count: 1 })
    expect(
      screen.getByText(copy.lands.after('Trust strip', copy.lands.where.template)),
    ).toBeTruthy()
  })

  it('shows the AI entry as coming soon, not clickable', () => {
    setup()
    const generate = screen.getByRole('button', { name: new RegExp(copy.generate.label) })
    expect((generate as HTMLButtonElement).disabled).toBe(true)
  })

  it('lists installed apps by app under Apps', async () => {
    const { user } = setup()
    expect(findRow('Product reviews')).toBeNull()
    await user.click(screen.getByRole('tab', { name: copy.tabs.apps }))
    expect(category('Reviews')).toBeTruthy()
    await user.click(row('Product reviews'))
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ componentType: 'ReviewsWidget' })
  })

  it('adds a fresh copy of a saved section from the Saved tab (frame 89)', async () => {
    saved.state = { status: 'ready', items: [BANNER] }
    const { onDone, user } = setup()
    await user.click(screen.getByRole('tab', { name: copy.tabs.saved }))
    expect(screen.getByText(/^Saved \d+ Oct|^Saved Oct \d+/)).toBeTruthy()
    await user.click(row('Sale banner'))
    const [insert, replace] = dispatch.mock.calls.map(([action]) => action)
    expect(insert).toMatchObject({ type: 'insert', componentType: 'Hero', destinationIndex: 1 })
    expect(replace.data.props.heading).toBe('Sale')
    expect(replace.data.props.id).not.toBe('old-id')
    expect(toast.success).toHaveBeenCalledWith(customizeContent.mySections.added('Sale banner'))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('renames and deletes a saved section from its menu (frame 89)', async () => {
    saved.state = { status: 'ready', items: [BANNER] }
    const mineCopy = customizeContent.mySections
    const { onDone, user } = setup()
    await user.click(screen.getByRole('tab', { name: copy.tabs.saved }))
    await user.click(screen.getByRole('button', { name: mineCopy.more('Sale banner') }))
    await user.click(await screen.findByRole('menuitem', { name: mineCopy.rename }))
    const input = screen.getByRole('textbox', { name: mineCopy.renameLabel('Sale banner') })
    await user.clear(input)
    await user.type(input, 'Diwali banner{Enter}')
    expect(mine.rename).toHaveBeenCalledExactlyOnceWith('s1', 'Diwali banner')
    await user.click(screen.getByRole('button', { name: mineCopy.more('Sale banner') }))
    await user.click(await screen.findByRole('menuitem', { name: mineCopy.remove }))
    expect(mine.remove).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: mineCopy.remove }))
    expect(mine.remove).toHaveBeenCalledExactlyOnceWith('s1')
    expect(onDone).not.toHaveBeenCalled()
  })

  it('stops offering sections on a full page until one is removed or hidden (Figma 698:92403)', () => {
    const section = (i: number, hidden = false) => ({
      type: 'RichText',
      props: { id: `s${i}`, ...(hidden ? { _hidden: true } : {}) },
    })
    puck.appState.data.content = [
      ...Array.from({ length: 24 }, (_, i) => section(i)),
      section(99, true),
    ]
    const { unmount } = render(
      <AddPicker
        mode="section"
        zone="root:default-zone"
        group={null}
        index={0}
        count={25}
        onDone={vi.fn()}
      />,
    )
    expect(screen.queryByText(copy.limit(25))).toBeNull()
    unmount()
    puck.appState.data.content = Array.from({ length: 25 }, (_, i) => section(i))
    setup({ index: 0 })
    expect(screen.getByText(copy.limit(25))).toBeTruthy()
    expect(row('Hero').closest('[inert]')).not.toBeNull()
  })
})

describe('AddPicker in a section (blocks)', () => {
  it('lists blocks under Blocks | Apps and adds one into the slot', async () => {
    const { user } = setup({ mode: 'block', zone: 'col-1:content', index: 0, count: 0 })
    expect(screen.getByRole('tab', { name: copy.tabs.blocks })).toBeTruthy()
    expect(screen.queryByRole('tab', { name: copy.tabs.sections })).toBeNull()
    await user.click(row('Heading'))
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({
      type: 'insert',
      componentType: 'Heading',
      destinationZone: 'col-1:content',
    })
  })
})

describe('AddPicker theme packs', () => {
  const renderWith = (packs: string[]) =>
    render(
      <ThemePacksContext.Provider value={packs}>
        <AddPicker
          mode="section"
          zone="root:default-zone"
          group={null}
          index={2}
          count={2}
          onDone={vi.fn()}
        />
      </ThemePacksContext.Provider>,
    )

  it('leaves the Zero Drift sections out for a store that has not turned the pack on', () => {
    renderWith([])
    expect(screen.queryByRole('button', { name: G.popups })).toBeNull()
  })

  it('files them into the same short groups once the pack is on', () => {
    renderWith(['zero-drift'])
    expect(category(G.popups)).toBeTruthy()
    expect(category(G.pageSections)).toBeTruthy()
  })
})

describe('AddPicker section pictures and styles', () => {
  it('shows the static pictures of a section and its styles at once, with no live frame', async () => {
    const { user } = setup({ index: 0 })
    await user.hover(row('Hero'))
    const sources = [...document.querySelectorAll('img')].map((img) => img.getAttribute('src'))
    expect(sources).toContain('/section-previews/Hero.webp')
    expect(sources).toContain('/section-previews/Hero--split.webp')
    expect(document.querySelector('iframe')).toBeNull()
  })

  it('adds the Blocks footer in its first style, a tree of groups and blocks', async () => {
    const components = puck.config.components as Record<string, unknown>
    components.BlocksFooter = { label: 'Blocks footer', defaultProps: { content: [], gap: 40 } }
    components.BlocksGroup = { label: 'Group', defaultProps: { content: [], gap: 16 } }
    try {
      render(
        <ThemePacksContext.Provider value={['blocks']}>
          <AddPicker
            mode="section"
            zone="footer-zone"
            group="footer"
            index={0}
            count={0}
            onDone={vi.fn()}
          />
        </ThemePacksContext.Provider>,
      )
      const user = userEvent.setup()
      await user.click(row('Blocks footer'))
      const replace = dispatch.mock.calls
        .map(([action]) => action)
        .find((a) => a.type === 'replace')
      const content = replace?.data.props.content as { type: string; props: { id?: string } }[]
      expect(content.map((c) => c.type)).toEqual(['BlocksGroup', 'BlocksDivider', 'BlocksGroup'])
      // Each block gets its own defaults and a fresh id.
      expect(content[0]?.props).toMatchObject({ gap: 48, direction: 'row' })
      expect(content[0]?.props.id).toBeTruthy()
    } finally {
      delete components.BlocksFooter
      delete components.BlocksGroup
    }
  })
})

// @vitest-environment jsdom
import type { TemplateSection } from '@commerce/core/theme'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { requestRename } from '@/lib/customize-canvas-events'
import { CHROME_ROW_SELECTED } from '@/lib/customize-chrome'
import { copyBlock } from '@/lib/customize-clipboard'
import { getLayerHover, setLayerHover } from '@/lib/customize-layers'
import { type LiquidBlockFocus, LiquidBlocksContext } from '@/lib/customize-theme-context'
import { StorageScopeContext } from '@/lib/storage-scope'
import SectionTreeItem from './section-tree-item'

const tree = customizeContent.tree

// A Puck store with one component type whose `slides` array field is its blocks.
const dispatch = vi.fn()
const puck = {
  dispatch,
  // Nothing selected: no row is opened to show a selection.
  appState: { ui: { itemSelector: null }, data: { content: [], root: { props: {} } } },
  config: {
    components: {
      Hero: {
        label: 'Hero',
        fields: {
          heading: { type: 'text' },
          slides: {
            type: 'array',
            label: 'Slides',
            defaultItemProps: { title: 'New slide' },
            getItemSummary: (item: Record<string, unknown>) => String(item.title ?? ''),
          },
        },
      },
    },
  },
}
vi.mock('@/lib/customize-puck', async (original) => ({
  ...(await original<typeof import('@/lib/customize-puck')>()),
  useCustomizePuck: (select: (s: typeof puck) => unknown) => select(puck),
}))
vi.mock('@puckeditor/core', async (original) => ({
  ...(await original<typeof import('@puckeditor/core')>()),
  useGetPuck: () => () => ({ appState: { data: { content: [], root: { props: {} } } } }),
}))
vi.mock('motion/react', async (original) => ({
  ...(await original<typeof import('motion/react')>()),
  useReducedMotion: () => true,
}))
const motion = vi.hoisted(() => ({ scrollToSection: vi.fn(), deleteWithCollapse: vi.fn() }))
vi.mock('@/lib/customize-canvas-motion', () => motion)
// Its own tests cover the add popover; the save dialog talks to the API.
vi.mock('./add-section-popover', () => ({ default: () => null }))
vi.mock('./copy-to-pages-dialog', () => ({
  default: ({ name }: { name: string }) => <div role="dialog">copy {name}</div>,
}))
vi.mock('./save-section-dialog', () => ({
  default: ({ defaultName }: { defaultName: string }) => <div role="dialog">{defaultName}</div>,
}))

function hero(props: Record<string, unknown> = {}): TemplateSection {
  return {
    type: 'Hero',
    props: {
      id: 'hero-1',
      slides: [{ title: 'Summer' }, { title: 'Winter' }],
      ...props,
    },
  } as TemplateSection
}

function setup(section = hero(), overrides: Record<string, unknown> = {}) {
  render(
    <SectionTreeItem
      section={section}
      zone="root:default-zone"
      group={null}
      index={2}
      count={4}
      label="Hero"
      selected={false}
      locked={false}
      handle={null}
      isNew={false}
      {...overrides}
    />,
  )
  return userEvent.setup()
}

/** The `data` of the last `replace` dispatched. */
function replaced(): TemplateSection {
  const call = dispatch.mock.calls.findLast(([a]) => a.type === 'replace')
  if (!call) throw new Error('Nothing was replaced')
  return (call[0] as { data: TemplateSection }).data
}

beforeEach(() => {
  dispatch.mockClear()
  motion.scrollToSection.mockClear()
  motion.deleteWithCollapse.mockClear()
})

describe('SectionTreeItem', () => {
  it('selects the section in Puck, scrolls the canvas to it and opens its blocks', async () => {
    const user = setup()
    expect(screen.queryByRole('button', { name: tree.selectBlock('Summer') })).toBeNull()
    await user.click(screen.getByRole('button', { name: tree.select('Hero') }))
    expect(dispatch).toHaveBeenCalledWith({
      type: 'setUi',
      ui: { itemSelector: { index: 2, zone: 'root:default-zone' } },
    })
    expect(motion.scrollToSection).toHaveBeenCalledWith('hero-1', true)
    expect(screen.getByRole('button', { name: tree.selectBlock('Summer') })).toBeTruthy()
  })

  it('shows its merchant-given name instead of the type label', () => {
    setup(hero({ _name: 'Big banner' }))
    expect(screen.getByRole('button', { name: tree.select('Big banner') })).toBeTruthy()
  })

  it('toggles the blocks list', async () => {
    const user = setup()
    const toggle = screen.getByRole('button', { name: tree.showChildren('Hero') })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await user.click(toggle)
    expect(screen.getByRole('button', { name: tree.selectBlock('Winter') })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: tree.hideChildren('Hero') }))
    expect(screen.queryByRole('button', { name: tree.selectBlock('Winter') })).toBeNull()
  })

  it('hides and shows the section through a replace that keeps its id', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: tree.hide('Hero') }))
    expect(replaced().props).toMatchObject({ id: 'hero-1', _hidden: true })
  })

  it('adds a keyed block with the field defaults and removes one from its menu', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: tree.showChildren('Hero') }))
    await user.click(screen.getByRole('button', { name: tree.addBlock }))
    // Every list item is a block with its own key (old items get theirs on the first edit).
    expect(replaced().props.slides).toEqual([
      { title: 'Summer', _key: 'slides-0' },
      { title: 'Winter', _key: 'slides-1' },
      { title: 'New slide', _key: 'slides-2' },
    ])
    await user.click(screen.getByRole('button', { name: tree.blockMore('Summer') }))
    await user.click(await screen.findByRole('menuitem', { name: tree.removeItem }))
    // Unkeyed here (a doc loaded through normalizeDoc always has keys), so it is keyed afresh.
    expect(replaced().props.slides).toEqual([{ title: 'Winter', _key: 'slides-0' }])
  })

  it('renames inline: Enter saves, Escape cancels', async () => {
    const user = setup()
    await user.dblClick(screen.getByRole('button', { name: tree.select('Hero') }))
    const input = screen.getByRole('textbox', { name: tree.renameLabel('Hero') })
    await user.clear(input)
    await user.type(input, 'Main banner{Enter}')
    expect(replaced().props).toMatchObject({ id: 'hero-1', _name: 'Main banner' })

    dispatch.mockClear()
    await user.dblClick(screen.getByRole('button', { name: tree.select('Hero') }))
    await user.type(screen.getByRole('textbox', { name: tree.renameLabel('Hero') }), 'x{Escape}')
    // The double click also selects the row; nothing is renamed.
    expect(dispatch.mock.calls.some(([a]) => a.type === 'replace')).toBe(false)
  })

  it('duplicates, saves as my section and removes from the more menu', async () => {
    const user = setup()
    const more = () => screen.getByRole('button', { name: tree.more('Hero') })

    await user.click(more())
    await user.click(await screen.findByRole('menuitem', { name: tree.duplicateItem }))
    expect(dispatch).toHaveBeenCalledWith({
      type: 'duplicate',
      sourceIndex: 2,
      sourceZone: 'root:default-zone',
    })

    await user.click(more())
    await user.click(await screen.findByRole('menuitem', { name: tree.saveAsSection }))
    expect(screen.getByRole('dialog').textContent).toBe('Hero')

    await user.click(more())
    await user.click(await screen.findByRole('menuitem', { name: tree.removeItem }))
    expect(motion.deleteWithCollapse).toHaveBeenCalledWith(
      dispatch,
      { index: 2, zone: 'root:default-zone' },
      expect.anything(),
      true,
    )
  })

  it('copies a whole section of the page to other pages, never a header one (frame 88)', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: tree.more('Hero') }))
    await user.click(await screen.findByRole('menuitem', { name: tree.copyToPages }))
    expect(screen.getByRole('dialog').textContent).toBe('copy Hero')
    document.body.innerHTML = ''
    setup(hero(), { group: 'header', zone: 'root:header' })
    await user.click(screen.getByRole('button', { name: tree.more('Hero') }))
    expect(await screen.findByRole('menuitem', { name: tree.saveAsSection })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: tree.copyToPages })).toBeNull()
  })

  it('a locked section can be renamed but not duplicated, saved or removed', async () => {
    const user = setup(hero(), { locked: true })
    await user.click(screen.getByRole('button', { name: tree.more('Hero') }))
    expect(await screen.findByRole('menuitem', { name: tree.rename })).toBeTruthy()
    for (const name of [tree.duplicateItem, tree.saveAsSection, tree.removeItem])
      expect(screen.queryByRole('menuitem', { name })).toBeNull()
  })

  it('an emptied name goes back to the type, with the keys shown under the box', async () => {
    const user = setup(hero({ _name: 'Diwali banner' }))
    await user.dblClick(screen.getByRole('button', { name: tree.select('Diwali banner') }))
    expect(screen.getByText(tree.renameHint)).toBeTruthy()
    await user.clear(screen.getByRole('textbox', { name: tree.renameLabel('Diwali banner') }))
    await user.keyboard('{Enter}')
    expect(replaced().props._name).toBeUndefined()
    expect(screen.queryByText(tree.renameHint)).toBeNull()
  })

  it('F2 renames the picked row, also when its row shows only afterwards', () => {
    act(() => requestRename('hero-1'))
    setup(hero(), { selected: true })
    expect(screen.getByRole('textbox', { name: tree.renameLabel('Hero') })).toBeTruthy()
  })

  it('offers "Paste after" only with a copied section that may go there', async () => {
    const scope = { storeId: 's1', userId: 'u1' }
    const user = userEvent.setup()
    const row = (section: TemplateSection) => (
      <StorageScopeContext.Provider value={scope}>
        <SectionTreeItem
          section={section}
          zone="root:default-zone"
          group={null}
          index={2}
          count={4}
          label="Hero"
          selected={false}
          locked={false}
          handle={null}
          isNew={false}
        />
      </StorageScopeContext.Provider>
    )
    render(row(hero()))
    const more = () => screen.getByRole('button', { name: tree.more('Hero') })
    const paste = () => screen.queryByRole('menuitem', { name: tree.pasteAfter })
    await user.click(more())
    await screen.findByRole('menuitem', { name: tree.rename })
    expect(paste()).toBeNull()
    await user.keyboard('{Escape}')

    copyBlock(scope, { type: 'MainProduct', props: { id: 'main' } } as TemplateSection)
    await user.click(more())
    await screen.findByRole('menuitem', { name: tree.rename })
    expect(paste()).toBeNull()
    await user.keyboard('{Escape}')

    copyBlock(scope, { type: 'RichText', props: { id: 'text' } } as TemplateSection)
    await user.click(more())
    await user.click(await screen.findByRole('menuitem', { name: tree.pasteAfter }))
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'insert', componentType: 'RichText' }),
    )
  })

  it('offers "Move out" only for a block nested in a container', async () => {
    const user = setup(hero(), { parentName: 'Columns', depth: 1 })
    await user.click(screen.getByRole('button', { name: tree.more('Hero') }))
    expect(await screen.findByRole('menuitem', { name: tree.moveOut('Columns') })).toBeTruthy()
  })

  it('hovering the row marks its block for the canvas, and a canvas hover lights the row', async () => {
    const user = setup()
    const row = screen.getByRole('button', { name: tree.select('Hero') })
      .parentElement as HTMLElement
    await user.hover(row)
    expect(getLayerHover()).toEqual({ id: 'hero-1', from: 'tree' })
    await user.unhover(row)
    expect(getLayerHover().id).toBeNull()

    expect(row.className).not.toContain('bg-muted/60 text-foreground')
    act(() => setLayerHover('hero-1', 'canvas'))
    expect(row.className).toContain('bg-muted/60 text-foreground')
    act(() => setLayerHover('other', 'canvas'))
    expect(row.className).not.toContain('bg-muted/60 text-foreground')
  })

  describe('one filled row', () => {
    const filled = () =>
      [...document.querySelectorAll('div')]
        .filter((el) => CHROME_ROW_SELECTED.split(' ').every((c) => el.classList.contains(c)))
        .map((el) => el.querySelector('[aria-current="true"]')?.getAttribute('aria-label'))

    function withFocus(focus: LiquidBlockFocus | null) {
      const props = { zone: 'root:default-zone', group: null, index: 2, count: 4, label: 'Hero' }
      return (
        <LiquidBlocksContext.Provider value={{ fields: null, focus, setFocus: () => {} }}>
          <SectionTreeItem
            section={hero({
              slides: [
                { title: 'Summer', _key: 'a' },
                { title: 'Winter', _key: 'b' },
              ],
            })}
            {...props}
            selected
            locked={false}
            handle={null}
            isNew={false}
          />
        </LiquidBlocksContext.Provider>
      )
    }

    it('fills only the picked item, then only the section on the way back', () => {
      const { rerender } = render(withFocus({ sectionId: 'hero-1', blockId: 'b' }))
      expect(filled()).toEqual([tree.selectBlock('Winter')])
      rerender(withFocus(null))
      expect(filled()).toEqual([tree.select('Hero')])
    })

    it('hands the fill back to the section when the item is gone', () => {
      render(withFocus({ sectionId: 'hero-1', blockId: 'deleted' }))
      expect(filled()).toEqual([tree.select('Hero')])
    })

    it('never uses the accent the merchant picked for the admin', () => {
      expect(CHROME_ROW_SELECTED).not.toContain('primary')
    })
  })
})

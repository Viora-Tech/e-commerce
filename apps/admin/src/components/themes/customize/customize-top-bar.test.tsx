// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { customizeToolsContent } from '@/data/customize-tools'
import { themesContent } from '@/data/themes'
import { themeNameMenuContent, themeShareContent } from '@/data/themes-page'
import { PanelOpenerContext } from '@/lib/customize-panel'
import { type EditorTools, EditorToolsContext } from '@/lib/customize-tools'
import { EditorViewContext } from '@/lib/customize-view'
import type { ThemeItem } from '../theme-types'
import CustomizeTopBar from './customize-top-bar'

const copy = customizeContent.bar

vi.mock('@/lib/customize-puck', async (original) => ({
  ...(await original<typeof import('@/lib/customize-puck')>()),
  useCustomizePuck: (select: (s: unknown) => unknown) =>
    select({
      history: {
        back: vi.fn(),
        forward: vi.fn(),
        hasPast: false,
        hasFuture: false,
        histories: [],
        index: 0,
      },
      config: { components: {} },
    }),
}))
vi.mock('./zoom-menu', () => ({ default: () => null }))
vi.mock('./editor-more-menu', () => ({ default: () => null }))
vi.mock('./command-bar', () => ({ default: () => null }))
vi.mock('./editor-leave-dialog', () => ({ default: () => null }))

function setup(props: Partial<ComponentProps<typeof CustomizeTopBar>>) {
  const handlers = {
    onSave: vi.fn().mockResolvedValue(true),
    onPublish: vi.fn(),
    onDiscard: vi.fn(),
    onDevice: vi.fn(),
    onRecord: vi.fn(),
    onTemplate: vi.fn(),
    onSettings: vi.fn(),
  }
  render(
    <CustomizeTopBar
      live={false}
      dirty={false}
      saving={false}
      publishing={false}
      canPublish
      device="desktop"
      previewHref="/preview"
      codeHref="/code"
      preview={{ mode: 'light', darkMode: false, onMode: vi.fn() }}
      pickers={null}
      aiConnected={false}
      record={{ id: 't1', name: 'Copy of Waimers', role: 'unpublished' } as ThemeItem}
      pages={[]}
      {...handlers}
      {...props}
    />,
  )
  return { ...handlers, user: userEvent.setup() }
}

const button = (name: string) => screen.queryByRole('button', { name })

describe('CustomizeTopBar: "Save | ▾" (Figma "Editor sidebars · Shopify copy", frame 13)', () => {
  it('shows Save waiting for a change on a draft theme, Publish in its ▾', async () => {
    const { onPublish, user } = setup({})
    expect((button(copy.save) as HTMLButtonElement).disabled).toBe(true)
    expect(button(copy.publish)).toBeNull()
    expect(screen.getByText(themesContent.editor.draft)).toBeTruthy()
    await user.click(button(copy.saveMenu) as HTMLElement)
    await user.click(await screen.findByRole('menuitem', { name: /^Publish/ }))
    expect(onPublish).toHaveBeenCalled()
  })

  it('saves a draft theme with changes, and the status says so', async () => {
    const { onSave, user } = setup({ dirty: true })
    expect(screen.getByRole('status').textContent).toBe(copy.unsaved)
    // The chip keeps naming the theme's state (Figma 682:82056).
    expect(screen.getByText(themesContent.editor.draft)).toBeTruthy()
    await user.click(button(copy.save) as HTMLElement)
    expect(onSave).toHaveBeenCalled()
  })

  it('on the live theme Save commits the changes; the ▾ has no Publish', async () => {
    const { onSave, onPublish, user } = setup({ live: true, dirty: true })
    await user.click(button(copy.save) as HTMLElement)
    expect(onSave).toHaveBeenCalled()
    expect(onPublish).not.toHaveBeenCalled()
    await user.click(button(copy.saveMenu) as HTMLElement)
    expect(await screen.findByRole('menuitem', { name: copy.saveAndPreview })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /^Publish/ })).toBeNull()
  })

  it('hides Publish from members who may not publish', async () => {
    const { user } = setup({ canPublish: false, dirty: true })
    await user.click(button(copy.saveMenu) as HTMLElement)
    await screen.findByRole('menu')
    expect(screen.queryByRole('menuitem', { name: /^Publish/ })).toBeNull()
  })

  it('discards only after the confirm, and only with changes', async () => {
    const { onDiscard, user } = setup({ dirty: true })
    await user.click(button(copy.saveMenu) as HTMLElement)
    await user.click(await screen.findByRole('menuitem', { name: copy.discardChanges }))
    expect(onDiscard).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: copy.discardConfirm }))
    expect(onDiscard).toHaveBeenCalled()
  })

  it('saves on Ctrl/⌘ + S only when something changed, and switches device on 1 2 3', () => {
    const clean = setup({})
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }),
    )
    expect(clean.onSave).not.toHaveBeenCalled()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }))
    expect(clean.onDevice).toHaveBeenCalledWith('mobile')
  })

  it('saves on Ctrl/⌘ + S with changes', () => {
    const { onSave } = setup({ dirty: true })
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true }),
    )
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('shows "All changes saved" when nothing is unsaved', () => {
    setup({ live: true })
    expect(screen.getByRole('status').textContent).toBe(copy.upToDate)
    expect(screen.getByText(themesContent.editor.live)).toBeTruthy()
  })

  it('says Saving… while Save runs', () => {
    setup({ live: true, dirty: true, saving: true })
    expect(screen.getByRole('status').textContent).toBe(copy.saving)
  })

  it('opens the theme’s menu from its name: preview, share, rename, code, back (frame 76)', async () => {
    const { user } = setup({})
    await user.click(screen.getByRole('button', { name: 'Copy of Waimers' }))
    await screen.findByRole('menu')
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      themeNameMenuContent.newTab,
      themeShareContent.action,
      themesContent.library.rename,
      themesContent.library.editCode,
      themesContent.editor.back,
    ])
  })

  it('has no Share preview on the live theme', async () => {
    const { user } = setup({
      live: true,
      record: { id: 't1', name: 'Waimers', role: 'main' } as ThemeItem,
    })
    await user.click(screen.getByRole('button', { name: 'Waimers' }))
    await screen.findByRole('menu')
    expect(screen.queryByRole('menuitem', { name: themeShareContent.action })).toBeNull()
  })

  it('goes back to Themes with an icon-only chevron', () => {
    setup({})
    const back = screen.getByRole('button', { name: themesContent.editor.back })
    expect(back.getAttribute('href')).toBeTruthy()
    expect(back.textContent).toBe('')
  })
})

describe('CustomizeTopBar: tools (Figma 1232:354, 1234:479, 1235:163)', () => {
  const tools = (over: Partial<EditorTools> = {}): EditorTools => ({
    versionsOpen: false,
    setVersionsOpen: vi.fn(),
    previewing: null,
    setPreviewing: vi.fn(),
    commandOpen: false,
    setCommandOpen: vi.fn(),
    openShortcuts: vi.fn(),
    openWhatsNew: vi.fn(),
    showTips: vi.fn(),
    ...over,
  })

  it('opens Build with AI from its small AI button', async () => {
    const openPanel = vi.fn()
    render(
      <PanelOpenerContext value={openPanel}>
        <TopBar />
      </PanelOpenerContext>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: customizeContent.rail.ai }))
    expect(openPanel).toHaveBeenCalledWith('ai')
  })

  it('has no Preview button of its own: Preview is in ⋯', () => {
    setup({})
    expect(screen.queryByRole('link', { name: copy.preview })).toBeNull()
  })

  it('says "Viewing an old version" while a version is on the canvas, and goes back on click', async () => {
    const value = tools({
      previewing: {
        batchId: 'b1',
        reason: 'save',
        createdAt: new Date(),
        createdBy: null,
        changes: { added: [], removed: [], edited: [] },
      },
    })
    const user = userEvent.setup()
    render(
      <EditorToolsContext value={value}>
        <TopBar />
      </EditorToolsContext>,
    )
    await user.click(
      screen.getByRole('button', { name: customizeToolsContent.versions.viewingOld }),
    )
    expect(value.setPreviewing).toHaveBeenCalledWith(null)
  })

  it('hides both panels from its Full view button (frame 40)', async () => {
    const setFull = vi.fn()
    const user = userEvent.setup()
    render(
      <EditorViewContext
        value={{
          left: true,
          right: true,
          full: false,
          setLeft: vi.fn(),
          setRight: vi.fn(),
          setFull,
        }}
      >
        <TopBar />
      </EditorViewContext>,
    )
    await user.click(screen.getByRole('button', { name: customizeContent.view.fullView }))
    expect(setFull).toHaveBeenCalledWith(true)
  })

  it('opens the command bar on Ctrl+K', async () => {
    const value = tools()
    const user = userEvent.setup()
    render(
      <EditorToolsContext value={value}>
        <TopBar />
      </EditorToolsContext>,
    )
    await user.keyboard('{Control>}k{/Control}')
    expect(value.setCommandOpen).toHaveBeenCalledWith(true)
  })
})

function TopBar() {
  return (
    <CustomizeTopBar
      live={false}
      dirty={false}
      saving={false}
      publishing={false}
      canPublish
      device="desktop"
      previewHref="/preview"
      codeHref="/code"
      preview={{ mode: 'light', darkMode: false, onMode: vi.fn() }}
      pickers={null}
      aiConnected={false}
      record={{ id: 't1', name: 'Copy of Waimers', role: 'unpublished' } as ThemeItem}
      pages={[]}
      onSave={vi.fn().mockResolvedValue(true)}
      onPublish={vi.fn()}
      onDiscard={vi.fn()}
      onDevice={vi.fn()}
      onRecord={vi.fn()}
      onTemplate={vi.fn()}
      onSettings={vi.fn()}
    />
  )
}

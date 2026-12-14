// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { customizeToolsContent } from '@/data/customize-tools'
import { themesContent } from '@/data/themes'
import { type EditorTools, EditorToolsContext } from '@/lib/customize-tools'
import type { ThemeItem } from '../theme-types'
import CustomizeTopBar from './customize-top-bar'

const copy = customizeContent.bar

vi.mock('@/lib/customize-puck', async (original) => ({
  ...(await original<typeof import('@/lib/customize-puck')>()),
  useCustomizePuck: (select: (s: unknown) => unknown) =>
    select({ history: { back: vi.fn(), forward: vi.fn(), hasPast: false, hasFuture: false } }),
}))
vi.mock('./zoom-menu', () => ({ default: () => null }))
vi.mock('./editor-more-menu', () => ({ default: () => null }))
vi.mock('./command-bar', () => ({ default: () => null }))

function setup(props: Partial<ComponentProps<typeof CustomizeTopBar>>) {
  const handlers = {
    onSave: vi.fn(),
    onPublish: vi.fn(),
    onDiscard: vi.fn(),
    onDevice: vi.fn(),
    onRecord: vi.fn(),
    onTemplate: vi.fn(),
    onSettings: vi.fn(),
  }
  render(
    <CustomizeTopBar
      name="Copy of Waimers"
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

describe('CustomizeTopBar: "Save | ▾" (Figma "Editor sidebars · Shopify copy", frame 10)', () => {
  it('shows Save waiting for a change on a draft theme, Publish in its ▾', async () => {
    const { onPublish, user } = setup({})
    expect((button(copy.save) as HTMLButtonElement).disabled).toBe(true)
    expect(button(copy.publish)).toBeNull()
    expect(screen.getByText(themesContent.editor.draft)).toBeTruthy()
    await user.click(button(copy.saveMenu) as HTMLElement)
    await user.click(await screen.findByRole('menuitem', { name: copy.publish }))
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

  it('on the live theme one Save commits the changes, with no ▾', async () => {
    const { onSave, onPublish, user } = setup({ live: true, dirty: true })
    expect(button(copy.saveMenu)).toBeNull()
    await user.click(button(copy.save) as HTMLElement)
    expect(onSave).toHaveBeenCalled()
    expect(onPublish).not.toHaveBeenCalled()
  })

  it('hides Publish from members who may not publish', () => {
    setup({ canPublish: false, dirty: true })
    expect(button(copy.saveMenu)).toBeNull()
    expect(button(copy.save)).toBeTruthy()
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
    ...over,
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
      name="Copy of Waimers"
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
      onSave={vi.fn()}
      onPublish={vi.fn()}
      onDiscard={vi.fn()}
      onDevice={vi.fn()}
      onRecord={vi.fn()}
      onTemplate={vi.fn()}
      onSettings={vi.fn()}
    />
  )
}

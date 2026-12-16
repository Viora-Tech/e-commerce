// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { customizeTipsContent } from '@/data/customize-tips'
import { customizeToolsContent } from '@/data/customize-tools'
import { PanelOpenerContext } from '@/lib/customize-panel'
import { type EditorTools, EditorToolsContext } from '@/lib/customize-tools'
import type { ThemeItem } from '../theme-types'
import EditorMoreMenu from './editor-more-menu'

const menu = customizeToolsContent.menu
const bar = customizeContent.bar

const themes = vi.hoisted(() => ({ rename: vi.fn(), duplicate: vi.fn() }))
vi.mock('@/lib/api-client', () => ({ api: { themes } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('./audit-menu-item', () => ({ default: () => null }))

const openPanel = vi.fn()

beforeEach(() => {
  themes.duplicate.mockReset().mockResolvedValue({ id: 't2', name: 'Copy of Waimers' })
})

const record = {
  id: 't1',
  name: 'Waimers',
  role: 'main',
  updatedAt: new Date(),
} as ThemeItem

async function open() {
  const tools: EditorTools = {
    versionsOpen: false,
    setVersionsOpen: vi.fn(),
    previewing: null,
    setPreviewing: vi.fn(),
    commandOpen: false,
    setCommandOpen: vi.fn(),
    openShortcuts: vi.fn(),
    openWhatsNew: vi.fn(),
    showTips: vi.fn(),
  }
  const user = userEvent.setup()
  render(
    <EditorToolsContext value={tools}>
      <PanelOpenerContext value={openPanel}>
        <EditorMoreMenu
          record={record}
          codeHref="/code"
          previewHref="/preview"
          aiConnected={false}
          preview={{ mode: 'light', darkMode: false, onMode: vi.fn() }}
          onRecord={vi.fn()}
        />
      </PanelOpenerContext>
    </EditorToolsContext>,
  )
  await user.click(screen.getByRole('button', { name: bar.more }))
  await screen.findByRole('menu')
  return { tools, user }
}

describe('Editor ⋯ menu (frame 12)', () => {
  it('is one menu without submenus: Preview store, Version history, shortcuts, Help, Edit code', async () => {
    await open()
    for (const name of [
      menu.previewStore,
      bar.versions,
      customizeContent.panels.settings,
      menu.shortcuts,
      customizeContent.help.whatsNew,
      menu.help,
      customizeContent.help.support,
      bar.editCode,
      menu.rename,
      menu.duplicate,
    ])
      expect(screen.getByRole('menuitem', { name: new RegExp(name) })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: menu.previewStore }).getAttribute('href')).toBe(
      '/preview',
    )
    expect(screen.queryByRole('menuitem', { name: bar.discard })).toBeNull()
  })

  it("opens Page settings on the left and What's new as a dialog (they left the rail)", async () => {
    const { user } = await open()
    await user.click(screen.getByRole('menuitem', { name: customizeContent.panels.settings }))
    expect(openPanel).toHaveBeenCalledWith('settings')
  })

  it("opens What's new and links Get support", async () => {
    const { tools, user } = await open()
    expect(
      screen.getByRole('menuitem', { name: customizeContent.help.support }).getAttribute('href'),
    ).toMatch(/^https:\/\/wa\.me\//)
    await user.click(screen.getByRole('menuitem', { name: customizeContent.help.whatsNew }))
    expect(tools.openWhatsNew).toHaveBeenCalledTimes(1)
  })

  it('shows the three tips again (frame 77)', async () => {
    const { tools, user } = await open()
    await user.click(screen.getByRole('menuitem', { name: customizeTipsContent.again }))
    expect(tools.showTips).toHaveBeenCalledTimes(1)
  })

  it('opens Version history as the side panel', async () => {
    const { tools, user } = await open()
    await user.click(screen.getByRole('menuitem', { name: bar.versions }))
    expect(tools.setVersionsOpen).toHaveBeenCalledWith(true)
  })

  it('duplicates the theme', async () => {
    await open()
    fireEvent.click(screen.getByRole('menuitem', { name: menu.duplicate }))
    expect(themes.duplicate).toHaveBeenCalledWith({ id: 't1' })
  })
})

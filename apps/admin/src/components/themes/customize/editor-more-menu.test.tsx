// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { customizeToolsContent } from '@/data/customize-tools'
import { type EditorTools, EditorToolsContext } from '@/lib/customize-tools'
import type { ThemeItem } from '../theme-types'
import EditorMoreMenu from './editor-more-menu'

const menu = customizeToolsContent.menu
const bar = customizeContent.bar

const themes = vi.hoisted(() => ({ rename: vi.fn(), duplicate: vi.fn() }))
vi.mock('@/lib/api-client', () => ({ api: { themes } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('./audit-menu-item', () => ({ default: () => null }))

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
  }
  const user = userEvent.setup()
  render(
    <EditorToolsContext value={tools}>
      <EditorMoreMenu
        record={record}
        dirty={false}
        saving={false}
        codeHref="/code"
        previewHref="/preview"
        aiConnected={false}
        preview={{ mode: 'light', darkMode: false, onMode: vi.fn() }}
        onDiscard={vi.fn()}
        onRecord={vi.fn()}
      />
    </EditorToolsContext>,
  )
  await user.click(screen.getByRole('button', { name: bar.more }))
  await screen.findByRole('menu')
  return { tools, user }
}

describe('Editor ⋯ menu (Figma 1232:354)', () => {
  it('has Preview, Version history, shortcuts and Edit code; the rest under More', async () => {
    await open()
    for (const name of [
      menu.previewTab,
      bar.versions,
      menu.shortcuts,
      bar.editCode,
      menu.moreItems,
    ])
      expect(screen.getByRole('menuitem', { name: new RegExp(name) })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: menu.previewTab }).getAttribute('href')).toBe(
      '/preview',
    )
  })

  it('opens Version history as the side panel', async () => {
    const { tools, user } = await open()
    await user.click(screen.getByRole('menuitem', { name: bar.versions }))
    expect(tools.setVersionsOpen).toHaveBeenCalledWith(true)
  })

  it('duplicates the theme from More', async () => {
    await open()
    fireEvent.click(screen.getByRole('menuitem', { name: menu.moreItems }))
    fireEvent.click(await screen.findByRole('menuitem', { name: menu.duplicate }))
    expect(themes.duplicate).toHaveBeenCalledWith({ id: 't1' })
  })
})

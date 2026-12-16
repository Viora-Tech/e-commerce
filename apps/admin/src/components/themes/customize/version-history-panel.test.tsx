// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeToolsContent } from '@/data/customize-tools'
import { type EditorTools, EditorToolsContext } from '@/lib/customize-tools'
import VersionHistoryPanel from './version-history-panel'

const copy = customizeToolsContent.versions

const versions = vi.hoisted(() => ({ list: vi.fn(), restore: vi.fn(), putBack: vi.fn() }))
vi.mock('@/lib/api-client', () => ({ api: { themes: { versions } } }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/customize-puck', () => ({
  useCustomizePuck: (select: (s: unknown) => unknown) =>
    select({ config: { components: { CategoryPanels: { label: 'Category panels' } } } }),
}))

const batch = {
  batchId: 'b1',
  reason: 'save' as const,
  createdAt: new Date('2026-12-03T13:10:00Z'),
  createdBy: 'Riya Mehra',
  changes: { edited: ['CategoryPanels'], added: [], removed: [] },
}

beforeEach(() => {
  versions.list.mockReset().mockResolvedValue([batch])
  versions.restore.mockReset().mockResolvedValue({ restored: 1, replaced: [] })
  versions.putBack.mockReset().mockResolvedValue({ ok: true })
  toast.success.mockReset()
})

function setup(dirty = true) {
  const tools: EditorTools = {
    versionsOpen: true,
    setVersionsOpen: vi.fn(),
    previewing: null,
    setPreviewing: vi.fn(),
    commandOpen: false,
    setCommandOpen: vi.fn(),
    openShortcuts: vi.fn(),
    openWhatsNew: vi.fn(),
    showTips: vi.fn(),
  }
  const onRestored = vi.fn()
  render(
    <EditorToolsContext value={tools}>
      <VersionHistoryPanel
        theme={{ id: 't1', name: 'Waimers', live: false }}
        me="Kuldeep"
        dirty={dirty}
        onRestored={onRestored}
      />
    </EditorToolsContext>,
  )
  return { tools, onRestored, user: userEvent.setup() }
}

describe('Version history panel (Figma 1234:479)', () => {
  it('lists Now, then each save with who and what it changed', async () => {
    setup()
    expect(screen.getByText(copy.now)).toBeTruthy()
    expect(screen.getByText(`${copy.current} · Kuldeep`)).toBeTruthy()
    expect(screen.getByText(copy.unsaved)).toBeTruthy()
    expect(await screen.findByText('Edited Category panels')).toBeTruthy()
    expect(screen.getByText('Riya Mehra')).toBeTruthy()
    expect(screen.getByText(copy.saved)).toBeTruthy()
  })

  it('lists no draft row when everything is saved', async () => {
    setup(false)
    expect(await screen.findByText('Edited Category panels')).toBeTruthy()
    expect(screen.queryByText(copy.now)).toBeNull()
    expect(screen.queryByText(copy.unsaved)).toBeNull()
  })

  it('previews a picked version on the canvas', async () => {
    const { tools, user } = setup()
    await user.click(await screen.findByText('Edited Category panels'))
    await user.click(screen.getByRole('button', { name: copy.preview }))
    expect(tools.setPreviewing).toHaveBeenCalledWith(batch)
  })

  it('restores as the draft, and the toast can undo it', async () => {
    const { onRestored, user } = setup()
    await user.click(await screen.findByText('Edited Category panels'))
    await user.click(screen.getByRole('button', { name: copy.restore }))
    expect(versions.restore).toHaveBeenCalledWith({ themeId: 't1', batchId: 'b1' })
    expect(onRestored).toHaveBeenCalledTimes(1)
    const [, options] = toast.success.mock.calls[0] as [string, { action: { onClick: () => void } }]
    options.action.onClick()
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalledTimes(2))
    expect(versions.putBack).toHaveBeenCalledWith({ themeId: 't1', replaced: [] })
  })

  it('closes from its X', async () => {
    const { tools, user } = setup()
    await user.click(screen.getByRole('button', { name: copy.close }))
    expect(tools.setVersionsOpen).toHaveBeenCalledWith(false)
    expect(tools.setPreviewing).toHaveBeenCalledWith(null)
  })
})

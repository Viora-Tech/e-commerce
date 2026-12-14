// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { EditorToolsContext } from '@/lib/customize-tools'
import { EDITOR_HELP_URL } from './customize-rail'
import HelpPanel from './help-panel'

const copy = customizeContent.help

function setup() {
  const tools = {
    versionsOpen: false,
    setVersionsOpen: vi.fn(),
    previewing: null,
    setPreviewing: vi.fn(),
    commandOpen: false,
    setCommandOpen: vi.fn(),
    openShortcuts: vi.fn(),
  }
  const onDone = vi.fn()
  render(
    <EditorToolsContext value={tools}>
      <HelpPanel onDone={onDone} />
    </EditorToolsContext>,
  )
  return { tools, onDone, user: userEvent.setup() }
}

describe('HelpPanel (frame 27)', () => {
  it('opens the shortcuts dialog and closes itself', async () => {
    const { tools, onDone, user } = setup()
    await user.click(screen.getByRole('button', { name: new RegExp(copy.shortcuts) }))
    expect(tools.openShortcuts).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('links to the editor guide and support, and says what is new', () => {
    setup()
    expect(screen.getByRole('link', { name: copy.guide }).getAttribute('href')).toBe(
      EDITOR_HELP_URL,
    )
    expect(screen.getByRole('link', { name: copy.support }).getAttribute('href')).toMatch(
      /^https:\/\/wa\.me\//,
    )
    for (const item of copy.news) expect(screen.getByText(item)).toBeTruthy()
  })
})

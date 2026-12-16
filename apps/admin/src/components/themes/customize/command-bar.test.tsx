// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeToolsContent } from '@/data/customize-tools'
import { MAIN_ZONE } from '@/lib/customize-doc'
import { type EditorTools, EditorToolsContext } from '@/lib/customize-tools'
import CommandBar from './command-bar'

const copy = customizeToolsContent.command

const puck = vi.hoisted(() => ({ dispatch: vi.fn(), back: vi.fn() }))
vi.mock('@/lib/customize-puck', () => ({
  useCustomizePuck: (select: (s: unknown) => unknown) =>
    select({
      dispatch: puck.dispatch,
      history: { back: puck.back, forward: vi.fn(), hasPast: true, hasFuture: false },
      config: { components: { Hero: { label: 'Hero banner' } } },
      appState: {
        ui: { itemSelector: null },
        data: {
          root: { props: {} },
          content: [{ type: 'Hero', props: { id: 'h1' } }],
          zones: {},
        },
      },
    }),
}))

function setup() {
  const tools: EditorTools = {
    versionsOpen: false,
    setVersionsOpen: vi.fn(),
    previewing: null,
    setPreviewing: vi.fn(),
    commandOpen: true,
    setCommandOpen: vi.fn(),
    openShortcuts: vi.fn(),
    openWhatsNew: vi.fn(),
    showTips: vi.fn(),
  }
  const props = {
    pages: [{ key: 'product' as const, suffix: '' }],
    onTemplate: vi.fn(),
    onSettings: vi.fn(),
    onDevice: vi.fn(),
    onSave: vi.fn(),
    onPublish: vi.fn(),
    previewHref: '/preview',
    dirty: true,
    live: false,
    canPublish: true,
  }
  render(
    <EditorToolsContext value={tools}>
      <CommandBar {...props} />
    </EditorToolsContext>,
  )
  return { tools, props, user: userEvent.setup() }
}

describe('Command bar (Figma 1235:163)', () => {
  it('lists Add, Go to and Do, with the page’s sections', () => {
    setup()
    expect(screen.getByText(copy.groups.add)).toBeTruthy()
    expect(screen.getByText(copy.groups.goTo)).toBeTruthy()
    expect(screen.getByText(copy.groups.do)).toBeTruthy()
    expect(screen.getByText('Hero banner')).toBeTruthy()
  })

  it('is keyboard first: typing filters, Enter runs and closes', async () => {
    const { tools, props, user } = setup()
    await user.type(screen.getByPlaceholderText(copy.placeholder), 'show phone')
    await user.keyboard('{Enter}')
    expect(props.onDevice).toHaveBeenCalledWith('mobile')
    expect(tools.setCommandOpen).toHaveBeenCalledWith(false)
  })

  it('selects a section in Layers', async () => {
    const { user } = setup()
    await user.click(screen.getByText('Hero banner'))
    expect(puck.dispatch).toHaveBeenCalledWith({
      type: 'setUi',
      ui: { itemSelector: { index: 0, zone: MAIN_ZONE } },
    })
  })
})

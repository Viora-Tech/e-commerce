import { describe, expect, it, vi } from 'vitest'
import { customizeToolsContent } from '@/data/customize-tools'
import { type CommandActions, type CommandState, editorCommands } from './customize-commands'

const copy = customizeToolsContent.command

const state = (over: Partial<CommandState> = {}): CommandState => ({
  sections: [{ key: 'a', name: 'Category panels', select: vi.fn() }],
  selected: null,
  pages: [{ key: 'product.', label: 'Default product', open: vi.fn() }],
  themeGroups: [{ key: 'cards', label: 'Product cards' }],
  embeds: [{ type: 'emi-pay-later/Offers', label: 'EMI offers', enabled: false }],
  canUndo: false,
  canRedo: false,
  dirty: false,
  canPublish: true,
  live: false,
  ...over,
})

const act = (): CommandActions => ({
  addSection: vi.fn(),
  openTheme: vi.fn(),
  openApps: vi.fn(),
  toggleEmbed: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn(),
  save: vi.fn(),
  publish: vi.fn(),
  preview: vi.fn(),
  device: vi.fn(),
  versions: vi.fn(),
  shortcuts: vi.fn(),
  removeSelected: vi.fn(),
})

const labels = (s: CommandState, a = act()) =>
  editorCommands(s, a, copy, 'Ctrl').map((c) => c.label)

describe('editorCommands', () => {
  it('offers add, go to and do entries, in that order', () => {
    const list = editorCommands(state(), act(), copy, 'Ctrl')
    expect(list[0]).toMatchObject({ group: 'add', label: copy.addSection, hint: copy.atEnd })
    expect(list.map((c) => c.label)).toContain('Category panels')
    expect(list.map((c) => c.label)).toContain('Theme settings › Product cards')
    expect(list.map((c) => c.group)).toEqual(
      [...list.map((c) => c.group)].sort(
        (a, b) => ['add', 'goTo', 'do'].indexOf(a) - ['add', 'goTo', 'do'].indexOf(b),
      ),
    )
  })

  it('offers undo, redo, save and remove only when they can run', () => {
    expect(labels(state())).not.toContain(copy.undo)
    expect(labels(state())).not.toContain(copy.save)
    const ready = labels(state({ canUndo: true, canRedo: true, dirty: true, selected: 'Hero' }))
    expect(ready).toEqual(
      expect.arrayContaining([copy.undo, copy.redo, copy.save, copy.remove('Hero')]),
    )
    // The live theme saves to go live: no separate Publish.
    expect(labels(state({ live: true }))).not.toContain(copy.publish)
  })

  it('runs the picked entry: an embed switches the other way, a group opens by name', () => {
    const a = act()
    const list = editorCommands(state(), a, copy, 'Ctrl')
    list.find((c) => c.label === copy.turnOn('EMI offers'))?.run()
    expect(a.toggleEmbed).toHaveBeenCalledWith('emi-pay-later/Offers', true)
    list.find((c) => c.id === 'theme:cards')?.run()
    expect(a.openTheme).toHaveBeenCalledWith('Product cards')
    list.find((c) => c.id === 'device:mobile')?.run()
    expect(a.device).toHaveBeenCalledWith('mobile')
  })
})

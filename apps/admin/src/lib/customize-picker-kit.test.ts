import { describe, expect, it } from 'vitest'
import { addSectionContent } from '../data/customize-add-section'
import { PICKER_GROUPS, pickerGroups } from './customize-picker-groups'

describe('the Blocks kit in the Add panel', () => {
  it('has its own "Blocks" group holding every kit block, each with a description', async () => {
    const { BLOCKS_KIT_PAGE_SECTIONS, BLOCKS_KIT_SECTIONS } = await import('@commerce/blocks/puck')
    const kit = PICKER_GROUPS.filter((g) => g.id.startsWith('blocks'))
    expect(kit.flatMap((g) => [...g.types])).toEqual([
      ...BLOCKS_KIT_PAGE_SECTIONS,
      ...BLOCKS_KIT_SECTIONS,
    ])
    expect(addSectionContent.addSection.groups.blocks).toBe('Blocks')
    const descriptions = addSectionContent.addSection.descriptions as Record<string, string>
    for (const type of [...BLOCKS_KIT_PAGE_SECTIONS, ...BLOCKS_KIT_SECTIONS])
      expect(descriptions[type]).toBeTruthy()
  }, 60_000)

  it('lists kit blocks under Blocks, never in "More"', () => {
    expect(pickerGroups(['KitTabs', 'KitCountdown', 'KitVideo'])).toEqual([
      { id: 'blocks', types: ['KitVideo', 'KitCountdown', 'KitTabs'] },
    ])
  })
})

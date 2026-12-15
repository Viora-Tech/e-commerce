import { describe, expect, it } from 'vitest'
import { addSectionContent } from '../data/customize-add-section'
import { BUILD_PARTS, PICKER_GROUPS, pickerGroups } from './customize-picker-groups'

describe('the Blocks kit in the Add panel', () => {
  it('has one "Build your own" group holding every kit block, each with a description', async () => {
    const { BLOCKS_KIT_PAGE_SECTIONS, BLOCKS_KIT_SECTIONS } = await import('@commerce/blocks/puck')
    const kit = PICKER_GROUPS.filter((g) => g.id === 'buildYourOwn')
    expect(kit.flatMap((g) => [...g.types])).toEqual([
      ...BLOCKS_KIT_PAGE_SECTIONS,
      ...BLOCKS_KIT_SECTIONS,
    ])
    expect(addSectionContent.addSection.groups.buildYourOwn).toBe('Build your own')
    const descriptions = addSectionContent.addSection.descriptions as Record<string, string>
    for (const type of [...BLOCKS_KIT_PAGE_SECTIONS, ...BLOCKS_KIT_SECTIONS])
      expect(descriptions[type]).toBeTruthy()
  }, 60_000)

  it('lists kit blocks under Build your own, never in "More", with a label over each part', () => {
    expect(pickerGroups(['KitTabs', 'KitCountdown', 'KitVideo', 'KitStat', 'KitPopup'])).toEqual([
      {
        id: 'buildYourOwn',
        types: ['KitVideo', 'KitCountdown', 'KitTabs', 'KitStat', 'KitPopup'],
        parts: { KitVideo: 'layoutMotion', KitStat: 'proof', KitPopup: 'frames' },
      },
    ])
  })

  it('keeps all twenty-eight kit blocks in one group', () => {
    const all = BUILD_PARTS.flatMap((p) => [...p.types])
    expect(pickerGroups(all).map((g) => [g.id, g.types.length])).toEqual([['buildYourOwn', 28]])
  })
})

import { describe, expect, it } from 'vitest'
import { BLOCKS_THEME_PACK, createBlocksConfig } from '../src/puck-config'

describe('component labels', () => {
  it('gives every Blocks theme and kit component a readable name, never its raw type', () => {
    const config = createBlocksConfig(async () => [], { themePacks: [BLOCKS_THEME_PACK] })
    const blocks = Object.entries(config.components).filter(([type]) =>
      /^(Blocks|Kit)[A-Z]/.test(type),
    )
    expect(blocks.length).toBeGreaterThan(10)
    for (const [type, component] of blocks) {
      const label = (component as { label?: string }).label
      expect(label, type).toBeTruthy()
      expect(label, type).not.toBe(type)
    }
  })
})

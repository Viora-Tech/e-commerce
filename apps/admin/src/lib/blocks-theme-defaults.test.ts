import { createBlocksConfig } from '@commerce/blocks/puck'
import {
  BLOCKS_DEFAULTS,
  BLOCKS_THEME_TYPES,
  blocksFooterSection,
  walkTree,
} from '@commerce/core/theme'
import { describe, expect, it } from 'vitest'

const components = createBlocksConfig(async () => []).components as unknown as Record<
  string,
  {
    defaultProps?: Record<string, unknown>
    fields?: Record<string, { type: string; allow?: string[] }>
  }
>

describe('Blocks theme defaults', () => {
  it('match between the starter footer (core) and the blocks (Puck defaultProps)', () => {
    for (const type of Object.values(BLOCKS_THEME_TYPES)) {
      expect(components[type]?.defaultProps, type).toEqual(BLOCKS_DEFAULTS[type])
    }
  })

  it('build the starter footer only from registered blocks each slot allows', () => {
    walkTree(blocksFooterSection(), (node, place) => {
      expect(components[node.type], node.type).toBeDefined()
      if (!place) return
      const parent = walkParent(place.parentId)
      const allow = parent ? components[parent]?.fields?.[place.slot]?.allow : undefined
      expect(allow, `${node.type} in ${parent}`).toContain(node.type)
    })
  })
})

/** The type of the starter footer's node `id`. */
function walkParent(id: string): string | undefined {
  let type: string | undefined
  walkTree(blocksFooterSection(), (node) => {
    if (node.props.id === id) type = node.type
  })
  return type
}

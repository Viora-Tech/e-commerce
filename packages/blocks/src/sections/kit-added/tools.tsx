import type { ComponentConfig } from '@puckeditor/core'
import type { kitToolsChildren, kitToolsTypes } from '../../data/kit-added/tools'
import type { BlocksKitOptions } from '../blocks-kit'

type Added = (typeof kitToolsTypes)[number] | (typeof kitToolsChildren)[number]

/** Tool page blocks of the Blocks kit (names and words in `data/kit-added/tools.ts`). */
export function kitAddedTools(_options: BlocksKitOptions): Record<Added, ComponentConfig> {
  return {}
}

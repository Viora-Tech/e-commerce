import { createUsePuck } from '@puckeditor/core'

/** Selector hook over the Customize Puck store; every panel reads and dispatches through it. */
export const useCustomizePuck = createUsePuck()

export { SECTION_ICONS } from './customize-section-icons'

'use client'

import type { TemplateSection } from '@commerce/core/theme'
import { useReducedMotion } from 'motion/react'
import { withNewIds, withProps } from '@/lib/customize-block-panels'
import { scrollToSection } from '@/lib/customize-canvas-motion'
import { type CustomizeDoc, MAIN_ZONE } from '@/lib/customize-doc'
import { useCustomizePuck } from '@/lib/customize-puck'
import {
  findBlock,
  insertCopyActions,
  locateBlock,
  reorderActions,
  zoneItems,
} from '@/lib/customize-slots'

import type { SelectedBlockApi } from './selected-block'

/**
 * The Puck editor's `SelectedBlockApi` (`lib/selected-block.ts`): the block open in the settings
 * panel and the edits a panel makes, to its own settings or to a block inside it (a slideshow's
 * carousel). Each is one Puck action, so one undo. Provided by `puck-selected-block.tsx`.
 */
export function usePuckSelectedBlock(): SelectedBlockApi {
  const selected = useCustomizePuck((s) => s.selectedItem) as TemplateSection | null
  const data = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)
  const components = useCustomizePuck((s) => s.config.components)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const resolveDataById = useCustomizePuck((s) => s.resolveDataById)
  const selector = useCustomizePuck((s) => s.appState.ui.itemSelector)
  const reducedMotion = useReducedMotion()

  const replaceBlock = (block: TemplateSection) => {
    const at = locateBlock(data, block.props.id)
    if (!at) return
    dispatch({
      type: 'replace',
      destinationIndex: at.index,
      destinationZone: at.zone,
      data: block,
    })
  }
  return {
    selected,
    props: (selected?.props ?? {}) as Record<string, unknown>,
    data,
    components: components as SelectedBlockApi['components'],
    /** Change the open block's settings; `undefined` takes one away. */
    patch: (values: Record<string, unknown>) => {
      if (selected) replaceBlock(withProps(selected, values))
    },
    replaceSelected: replaceBlock,
    /** Change a block inside the open one. */
    patchBlock: (id: string, values: Record<string, unknown>) => {
      const block = findBlock(data, id)
      if (block) replaceBlock(withProps(block, values))
    },
    /** Load what a block shows again (products, reviews, the tabs' names) after a change to it. */
    reload: (id: string) => resolveDataById(id),
    /** Open a block's own settings and show it on the canvas. */
    openBlock: (id: string) => {
      const at = locateBlock(data, id)
      if (!at) return
      dispatch({ type: 'setUi', ui: { itemSelector: at } })
      scrollToSection(id, reducedMotion === true)
    },
    /** Put a copy of `block` (a section's starting one, say) at the end of a container and open it. */
    addCopy: (containerId: string, block: TemplateSection, count: number) => {
      const target = { zone: `${containerId}:content`, index: count }
      for (const action of insertCopyActions(target, withNewIds(block), count)) dispatch(action)
    },
    /** A drag in a panel's list: the same order in the container, this panel still open. */
    reorder: (containerId: string, before: string[], after: string[]) => {
      const [move] = reorderActions(`${containerId}:content`, before, after)
      if (move) dispatch(move)
    },
    deselect: () => dispatch({ type: 'setUi', ui: { itemSelector: null } }),
    setDoc: (change) =>
      dispatch({
        type: 'setData',
        data: (prev) => change(prev as unknown as CustomizeDoc) as never,
        recordHistory: true,
      }),
    addSection: (block) => {
      // After the selected section when it is in the page body; header and footer take their own.
      const count = zoneItems(data, MAIN_ZONE).length
      const target =
        selector && (selector.zone ?? MAIN_ZONE) === MAIN_ZONE
          ? { zone: MAIN_ZONE, index: selector.index + 1 }
          : { zone: MAIN_ZONE, index: count }
      for (const action of insertCopyActions(target, block, count)) dispatch(action)
    },
  }
}

'use client'

import { fieldVisible } from '@commerce/blocks/section-blocks'
import type { TemplateSection } from '@commerce/core/theme'
import { ChevronLeftIcon, Copy, Eye, EyeOff } from '@commerce/ui/icons'
import type { Field } from '@puckeditor/core'
import { motion, useReducedMotion } from 'motion/react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import type { CustomizeDoc } from '@/lib/customize-doc'
import {
  findItemBlock,
  itemBlockRows,
  withItemBlockDuplicated,
  withItemBlockRemoved,
  withItemBlockToggled,
  withItemBlockValue,
} from '@/lib/customize-item-blocks'
import { useCustomizePuck } from '@/lib/customize-puck'
import { locateBlock } from '@/lib/customize-slots'
import { storeItemName, useStoreMenus } from '@/lib/customize-store-menus'
import { useLiquidBlocks } from '@/lib/customize-theme-context'
import InspectorHead from './inspector-head'
import InspectorRemove from './inspector-remove'
import StableAutoField from './stable-auto-field'

type ItemBlockInspectorProps = {
  section: TemplateSection
  /** The section's name, for the way back. */
  sectionLabel: string
  blockId: string
}

/**
 * The right pane for one block of our own section (an announcement, a slide, a social link),
 * picked in Layers or on the canvas, the way Shopify's block view works: "‹ Section" back to
 * the section's own settings, the block's name with hide and duplicate in ⋯, only this block's
 * settings (those that apply, `visibleIf`), and a red "Remove block" at the bottom. Every edit
 * replaces the section's props, so it is one undo step and the canvas re-renders the section.
 */
export default function ItemBlockInspector({
  section,
  sectionLabel,
  blockId,
}: ItemBlockInspectorProps) {
  // Hooks
  const tree = useCopy(customizeContent.tree)
  const inspector = useCopy(customizeContent.inspector)
  const arrayCopy = useCopy(customizeContent.array)
  const { setFocus } = useLiquidBlocks()
  const storeMenus = useStoreMenus()
  const fields = useCustomizePuck((s) => s.config.components[section.type]?.fields)
  const data = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const reducedMotion = useReducedMotion()

  // Helpers
  const replaceProps = (props: Record<string, unknown>) => {
    const at = locateBlock(data, section.props.id)
    if (!at) return
    dispatch({
      type: 'replace',
      destinationIndex: at.index,
      destinationZone: at.zone,
      data: { ...section, props: { ...props, id: section.props.id } },
    })
  }

  // Render logic
  const place = findItemBlock(section.props, fields, blockId)
  const row = place
    ? itemBlockRows(section.props, fields, arrayCopy.itemFallback, (list, item) =>
        storeItemName(storeMenus, section.type, list, item),
      ).find((r) => r.id === blockId)
    : undefined

  const entries = Object.entries((place?.field.arrayFields ?? {}) as Record<string, Field>).filter(
    ([, field]) => fieldVisible(field, place?.item ?? {}),
  )

  // Early returns
  // The block is gone (removed, undone): the section's own settings show instead.
  if (!place || !row) return null

  return (
    <motion.section
      key={blockId}
      initial={reducedMotion ? false : { opacity: 0, x: 8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}
      className="flex min-h-0 flex-1 flex-col"
      aria-label={inspector.label}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain p-4">
        <InspectorHead
          context={
            <button
              type="button"
              onClick={() => setFocus(null)}
              className={`-ml-1 flex items-center gap-1 rounded-md px-1 hover:text-foreground ${CHROME_FOCUS}`}
            >
              <ChevronLeftIcon aria-hidden className="size-3.5" />
              {tree.backToSection(sectionLabel)}
            </button>
          }
          title={row.title}
          actions={[
            {
              label: inspector.duplicate,
              icon: Copy,
              onSelect: () =>
                replaceProps(withItemBlockDuplicated(section.props, fields, place.list, place.at)),
            },
            {
              label: row.hidden ? inspector.show : inspector.hide,
              icon: row.hidden ? Eye : EyeOff,
              onSelect: () =>
                replaceProps(withItemBlockToggled(section.props, fields, place.list, place.at)),
            },
          ]}
          onClose={() => {
            setFocus(null)
            dispatch({ type: 'setUi', ui: { itemSelector: null } })
          }}
        />
        <p className="-mt-2.5 text-xs leading-[1.0625rem] text-muted-foreground">
          {place.field.label ?? place.list}
        </p>
        {row.hidden ? (
          <p className="rounded-lg border border-border bg-muted/40 p-3 text-xs leading-[1.0625rem] text-muted-foreground">
            {tree.blockHiddenNote}
          </p>
        ) : null}
        {entries.length > 0 ? (
          <div className="flex flex-col gap-3.5">
            {entries.map(([key, field]) => (
              <StableAutoField
                key={key}
                field={field}
                value={place.item[key]}
                onChange={(value: unknown) =>
                  replaceProps(
                    withItemBlockValue(section.props, fields, place.list, place.at, key, value),
                  )
                }
              />
            ))}
          </div>
        ) : (
          <p className="px-1 text-caption font-normal text-muted-foreground">
            {inspector.emptyFields}
          </p>
        )}
      </div>
      <InspectorRemove
        label={inspector.removeBlock}
        ariaLabel={tree.removeBlock(row.title)}
        onRemove={() => {
          setFocus(null)
          replaceProps(withItemBlockRemoved(section.props, fields, place.list, place.at))
        }}
      />
    </motion.section>
  )
}

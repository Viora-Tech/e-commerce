'use client'

import type { TemplateSection } from '@commerce/core/theme'
import type { LiquidBlockItem } from '@commerce/core/theme-import'
import { ChevronLeftIcon, Eye, EyeOff } from '@commerce/ui/icons'
import { AutoField, type Field } from '@puckeditor/core'
import { motion, useReducedMotion } from 'motion/react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import type { CustomizeDoc } from '@/lib/customize-doc'
import { liquidItemFields } from '@/lib/customize-liquid-blocks'
import {
  liquidBlockRows,
  liquidBlockTypes,
  withLiquidBlockRemoved,
  withLiquidBlockSettings,
  withLiquidBlockToggled,
} from '@/lib/customize-liquid-tree'
import { useCustomizePuck } from '@/lib/customize-puck'
import { locateBlock } from '@/lib/customize-slots'
import { useImportedTheme, useLiquidBlocks } from '@/lib/customize-theme-context'
import InspectorHead from './inspector-head'
import InspectorRemove from './inspector-remove'
import PoliciesSourceNote from './policies-source-note'

type LiquidBlockInspectorProps = {
  section: TemplateSection
  /** The section's name, for the way back. */
  sectionLabel: string
  blockId: string
}

type ArrayFieldShape = { arrayFields?: Record<string, Field> }
type ObjectFieldShape = { objectFields?: Record<string, Field> }

/**
 * The right pane for one block of an imported Shopify section, picked in Layers (Shopify's
 * block view, Figma 1229:163's pattern): "‹ Section" back to the section's own settings above
 * the block's name, hide in the ⋯ menu, × to close, only this block type's settings, and a red
 * "Remove block" at the bottom. Every edit replaces the section's props, so it
 * is one undo step and the canvas re-renders the section.
 */
export default function LiquidBlockInspector({
  section,
  sectionLabel,
  blockId,
}: LiquidBlockInspectorProps) {
  // Hooks
  const tree = useCopy(customizeContent.tree)
  const inspector = useCopy(customizeContent.inspector)
  const theme = useImportedTheme()
  const { fields, setFocus } = useLiquidBlocks()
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
  const sectionType = typeof section.props.sectionType === 'string' ? section.props.sectionType : ''
  const blocks = (
    Array.isArray(section.props.blocks) ? section.props.blocks : []
  ) as LiquidBlockItem[]
  const index = blocks.findIndex((b) => b.id === blockId)
  const block = blocks[index]
  const types = theme ? liquidBlockTypes(theme.schemas[sectionType], theme) : []
  const row = liquidBlockRows(section.props, types)[index]
  const arrayFields = (fields?.[sectionType]?.blocks as ArrayFieldShape | undefined)?.arrayFields
  const settingFields = block
    ? ((liquidItemFields(arrayFields ?? {}, block).settings as ObjectFieldShape | undefined)
        ?.objectFields ?? {})
    : {}
  const entries = Object.entries(settingFields)

  // The block is gone (removed, undone): back to the section.
  if (!block || !row) {
    return null
  }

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
              label: row.hidden ? inspector.show : inspector.hide,
              icon: row.hidden ? Eye : EyeOff,
              onSelect: () => replaceProps(withLiquidBlockToggled(section.props, index)),
            },
          ]}
          onClose={() => {
            setFocus(null)
            dispatch({ type: 'setUi', ui: { itemSelector: null } })
          }}
        >
          <PoliciesSourceNote names={[row.type, row.typeName, row.title, sectionLabel]} />
        </InspectorHead>
        {row.typeName ? (
          <p className="-mt-2.5 text-xs leading-[1.0625rem] text-muted-foreground">
            {row.typeName}
          </p>
        ) : null}
        {row.hidden ? (
          <p className="rounded-lg border border-border bg-muted/40 p-3 text-xs leading-[1.0625rem] text-muted-foreground">
            {tree.blockHiddenNote}
          </p>
        ) : null}
        {entries.length > 0 ? (
          <div className="flex flex-col gap-3.5">
            {entries.map(([key, field]) => (
              <AutoField
                key={key}
                field={field}
                value={block.settings?.[key]}
                onChange={(value: unknown) =>
                  replaceProps(
                    withLiquidBlockSettings(section.props, index, {
                      ...block.settings,
                      [key]: value,
                    }),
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
          replaceProps(withLiquidBlockRemoved(section.props, index))
        }}
      />
    </motion.section>
  )
}

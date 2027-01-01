'use client'

import { type SectionGroup, SINGLE_SECTIONS, type TemplateSection } from '@commerce/core/theme'
import { useGetPuck } from '@puckeditor/core'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { deleteWithCollapse, scrollToSection } from '@/lib/customize-canvas-motion'
import { copiedBlock } from '@/lib/customize-clipboard'
import type { CustomizeDoc } from '@/lib/customize-doc'
import { renamedProps } from '@/lib/customize-insert'
import {
  type ItemBlockRow,
  itemBlockRows,
  itemBlockTypes,
  withItemBlockAdded,
  withItemBlockDuplicated,
  withItemBlockRemoved,
  withItemBlocksOrdered,
  withItemBlockToggled,
} from '@/lib/customize-item-blocks'
import { layerName, useLayerSearch } from '@/lib/customize-layer-search'
import { clearLayerHover, setLayerHover, useLayerHovered } from '@/lib/customize-layers'
import {
  type LiquidBlockRow,
  liquidBlockRows,
  liquidBlockTypes,
  liquidCanAddBlock,
  withLiquidBlockAdded,
  withLiquidBlockDuplicated,
  withLiquidBlockRemoved,
  withLiquidBlocksOrdered,
  withLiquidBlockToggled,
} from '@/lib/customize-liquid-tree'
import { pasteActions, pasteRefusal } from '@/lib/customize-paste'
import { useCustomizePuck } from '@/lib/customize-puck'
import { withAllProducts } from '@/lib/customize-row-detail'
import { sectionHandle } from '@/lib/customize-section-kinds'
import { onlyScreen } from '@/lib/customize-show-on'
import { hasSlots, moveOutActions, slotAncestors, slotZones } from '@/lib/customize-slots'
import { storeItemName, useStoreMenus } from '@/lib/customize-store-menus'
import { useImportedTheme, useLiquidBlocks } from '@/lib/customize-theme-context'
import { useStorageScope } from '@/lib/storage-scope'
import AddSectionPopover from './add-section-popover'
import CopyToPagesDialog from './copy-to-pages-dialog'
import LiquidSectionBlocks from './liquid-section-blocks'
import SaveSectionDialog from './save-section-dialog'
import SectionRow from './section-row'
import SlotZoneList from './slot-zone-list'

type SectionTreeItemProps = {
  section: TemplateSection
  zone: string
  group: SectionGroup | null
  index: number
  count: number
  label: string
  selected: boolean
  locked: boolean
  handle: ReactNode
  /** A row added after the tree mounted slides in; the ones there at load don't. */
  isNew: boolean
  /** Set for a block nested in a slot: its container's name, for "Move out of …". */
  parentName?: string | undefined
  /** How deep in slots this row sits (0 for a section in a group). */
  depth?: number | undefined
  /** A section's place among all of the page's sections. */
  place?: { at: number; of: number } | undefined
}

type SlotFields = Parameters<typeof slotZones>[1]

/**
 * One entry of the Sections tree: the insert line above it (a "+" between
 * this section and the one before), the row itself, and its blocks. Every
 * change is a Puck action, so selection, undo and the preview stay in step.
 */
export default function SectionTreeItem({
  section,
  zone,
  group,
  index,
  count,
  label,
  selected,
  locked,
  handle,
  isNew,
  parentName,
  depth = 0,
  place,
}: SectionTreeItemProps) {
  // Hooks
  const arrayCopy = useCopy(customizeContent.array)
  const treeCopy = useCopy(customizeContent.tree)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const fields = useCustomizePuck((s) => s.config.components[section.type]?.fields)
  const getPuck = useGetPuck()
  const reducedMotion = useReducedMotion()
  const importedTheme = useImportedTheme()
  const liquidBlocks = useLiquidBlocks()
  const storeMenus = useStoreMenus()
  const storageScope = useStorageScope()
  const hovered = useLayerHovered(section.props.id)
  const search = useLayerSearch()
  // Sections start closed (Shopify), unless picked; containers inside an opened section start
  // open, so what they hold is visible. The effect below opens any row holding the selection.
  const [open, setOpen] = useState(() => (depth === 0 ? selected : hasSlots(fields as SlotFields)))
  const [savingCopy, setSavingCopy] = useState(false)
  const [copying, setCopying] = useState(false)
  // A block inside this one is selected (from the canvas, a shortcut or the URL): open the row so
  // the selected row shows; the same for one of its list items picked on the canvas.
  const holdsSelection = useCustomizePuck((s) => {
    const zone = s.appState.ui.itemSelector?.zone
    if (!zone) return false
    return slotAncestors(s.appState.data as unknown as CustomizeDoc, zone).includes(
      section.props.id,
    )
  })
  useEffect(() => {
    if (holdsSelection || liquidBlocks.focus?.sectionId === section.props.id) setOpen(true)
  }, [holdsSelection, liquidBlocks.focus?.sectionId, section.props.id])

  // Helpers
  const moveTo = (to: number) => () => {
    dispatch({ type: 'reorder', sourceIndex: index, destinationIndex: to, destinationZone: zone })
    dispatch({ type: 'setUi', ui: { itemSelector: { index: to, zone } } })
  }
  const replaceProps = (props: Record<string, unknown>) =>
    dispatch({
      type: 'replace',
      destinationIndex: index,
      destinationZone: zone,
      data: { ...section, props: { ...props, id: section.props.id } },
    })

  const select = () => {
    dispatch({ type: 'setUi', ui: { itemSelector: { index, zone } } })
    scrollToSection(section.props.id, reducedMotion === true)
  }

  /** "Paste after": null with nothing copied, or when the copied block may not go here. */
  const pasteAfter = () => {
    const block = copiedBlock(storageScope)
    const data = getPuck().appState.data as unknown as CustomizeDoc
    if (!block || pasteRefusal(data, zone, block)) return null
    return () => {
      for (const action of pasteActions(data, { zone, index: index + 1 }, block)) dispatch(action)
    }
  }

  // An imported Shopify section keeps its blocks in `props.blocks`, typed by its schema.
  const liquidSchemaOf = () =>
    importedTheme &&
    section.type === 'LiquidSection' &&
    typeof section.props.sectionType === 'string'
      ? importedTheme.schemas[section.props.sectionType]
      : undefined

  // Event handlers
  const handleSelect = () => {
    liquidBlocks.setFocus(null)
    select()
    setOpen(true)
  }

  const handleSelectLiquidBlock = (row: LiquidBlockRow) => {
    select()
    liquidBlocks.setFocus({ sectionId: section.props.id, blockId: row.id })
  }

  const handleAddLiquidBlock = (type: string) => {
    if (!importedTheme) return
    const next = withLiquidBlockAdded(section.props, type, liquidSchemaOf(), importedTheme)
    replaceProps(next)
    setOpen(true)
    select()
    const added = (next.blocks as { id: string }[]).at(-1)
    if (added) liquidBlocks.setFocus({ sectionId: section.props.id, blockId: added.id })
  }

  const handleRemoveLiquidBlock = (blockIndex: number) => {
    const removed = (section.props.blocks as { id: string }[] | undefined)?.[blockIndex]
    if (removed && liquidBlocks.focus?.blockId === removed.id) liquidBlocks.setFocus(null)
    replaceProps(withLiquidBlockRemoved(section.props, blockIndex))
  }

  // Our own sections: each list item (announcement, slide, social link) is a block.
  const handleSelectItemBlock = (row: ItemBlockRow) => {
    select()
    liquidBlocks.setFocus({ sectionId: section.props.id, blockId: row.id })
  }

  const handleAddItemBlock = (list: string) => {
    const added = withItemBlockAdded(section.props, fields, list)
    replaceProps(added.props)
    setOpen(true)
    select()
    liquidBlocks.setFocus({ sectionId: section.props.id, blockId: added.id })
  }

  const handleItemBlock =
    (change: typeof withItemBlockToggled, clearFocus = false) =>
    (rowIndex: number) => {
      const row = itemRows[rowIndex]
      if (!row) return
      if (clearFocus && liquidBlocks.focus?.blockId === row.id) liquidBlocks.setFocus(null)
      replaceProps(change(section.props, fields, row.list, row.at))
    }

  // Render logic
  // A nested block's content after its name: "Text – Pro-grade gear…" (sections keep their name).
  const { name, detail } = layerName(
    section,
    label,
    index,
    depth,
    storeMenus?.menus,
    withAllProducts(storeMenus?.collections, treeCopy.allProducts),
  )
  // Imported sections keep Shopify's own blocks (above); ours turn list items into blocks.
  const ownFields = section.type === 'LiquidSection' ? undefined : fields
  const itemRows = itemBlockRows(section.props, ownFields, arrayCopy.itemFallback, (list, item) =>
    storeItemName(storeMenus, section.type, list, item),
  )
  const itemTypes = itemBlockTypes(section.props, ownFields)
  const hasItems = itemRows.length > 0 || itemTypes.length > 0
  const zones = slotZones(section.props, fields as SlotFields)
  const liquidSchema = liquidSchemaOf()
  const liquidTypes =
    liquidSchema && importedTheme ? liquidBlockTypes(liquidSchema, importedTheme) : []
  const liquidRows = liquidSchema ? liquidBlockRows(section.props, liquidTypes) : []
  const liquidCanAdd = liquidTypes.length > 0 && liquidCanAddBlock(section.props, liquidSchema)
  const hasLiquid = liquidRows.length > 0 || liquidCanAdd
  const hasBlocks = hasItems || zones.length > 0 || hasLiquid
  // A list item has no Puck selection of its own: its section stays selected underneath. Only
  // the item's row is filled then; an item that is gone (undone) hands the fill back.
  const focusedId =
    selected && liquidBlocks.focus?.sectionId === section.props.id
      ? liquidBlocks.focus.blockId
      : null
  const activeBlockId = [...liquidRows, ...itemRows].some((r) => r.id === focusedId)
    ? focusedId
    : null
  // Searching: a row holding matches is open on those alone; any other row folds as always.
  const filtering = search?.parents.has(section.props.id) === true
  const blocksOpen = open || filtering
  // A page's own section goes to other pages; a header or footer is on every page already.
  const copiesToPages = depth === 0 && group === null && !SINGLE_SECTIONS.has(section.type)
  const moveOut = parentName
    ? () => {
        for (const action of moveOutActions(
          getPuck().appState.data as unknown as CustomizeDoc,
          zone,
          index,
        ))
          dispatch(action)
      }
    : undefined

  return (
    <motion.div
      layout={reducedMotion ? false : 'position'}
      layoutDependency={index}
      initial={isNew && !reducedMotion ? { opacity: 0, y: -4 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.18, ease: 'easeOut' }}
      className="relative"
    >
      {search ? null : (
        <AddSectionPopover
          zone={zone}
          group={group}
          index={index}
          count={count}
          variant="line"
          slot={depth > 0}
        />
      )}
      <SectionRow
        section={section}
        name={name}
        place={place}
        detail={detail}
        selected={selected && activeBlockId === null}
        holdsPicked={activeBlockId !== null || holdsSelection}
        hovered={hovered}
        onHover={(on) =>
          on ? setLayerHover(section.props.id, 'tree') : clearLayerHover(section.props.id)
        }
        onlyOn={onlyScreen(section.props, fields)}
        locked={locked}
        handle={handle}
        blocksOpen={hasBlocks ? blocksOpen : null}
        onToggleBlocks={() => setOpen((v) => !v)}
        onSelect={handleSelect}
        onToggleHidden={() =>
          replaceProps({ ...section.props, _hidden: section.props._hidden !== true })
        }
        onDuplicate={() => dispatch({ type: 'duplicate', sourceIndex: index, sourceZone: zone })}
        pasteAfter={pasteAfter}
        onRename={(next) => replaceProps(renamedProps(section.props, next, label))}
        onCopyToPages={copiesToPages ? () => setCopying(true) : undefined}
        onSaveAsSection={() => setSavingCopy(true)}
        moveOutLabel={parentName}
        onMoveOut={moveOut}
        onMoveUp={index > 0 ? moveTo(index - 1) : undefined}
        onMoveDown={index < count - 1 ? moveTo(index + 1) : undefined}
        onRemove={(el) =>
          deleteWithCollapse(
            dispatch,
            { index, zone },
            el?.closest('li') ?? el,
            reducedMotion === true,
          )
        }
      />
      <AnimatePresence initial={false}>
        {hasBlocks && blocksOpen ? (
          <motion.div
            key="blocks"
            initial={reducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.18, ease: 'easeOut' }}
            // Clips a little outside, so a focused row keeps its whole ring (frame 78).
            className="overflow-clip [overflow-clip-margin:0.25rem]"
          >
            {hasLiquid ? (
              <LiquidSectionBlocks
                rows={liquidRows}
                types={liquidTypes}
                canAdd={liquidCanAdd}
                activeId={activeBlockId}
                onSelect={handleSelectLiquidBlock}
                onAdd={handleAddLiquidBlock}
                onToggleHidden={(i) => replaceProps(withLiquidBlockToggled(section.props, i))}
                onDuplicate={(i) => replaceProps(withLiquidBlockDuplicated(section.props, i))}
                onRemove={handleRemoveLiquidBlock}
                onReorder={(ids) => replaceProps(withLiquidBlocksOrdered(section.props, ids))}
                parentType={section.type}
                parentHandle={sectionHandle(section)}
                parentId={section.props.id}
              />
            ) : null}
            {hasItems && !hasLiquid ? (
              <LiquidSectionBlocks
                rows={itemRows}
                types={itemTypes}
                canAdd={itemTypes.length > 0}
                activeId={activeBlockId}
                onSelect={(row) => handleSelectItemBlock(row as ItemBlockRow)}
                onAdd={handleAddItemBlock}
                onToggleHidden={handleItemBlock(withItemBlockToggled)}
                onDuplicate={handleItemBlock(withItemBlockDuplicated)}
                onRemove={handleItemBlock(withItemBlockRemoved, true)}
                onReorder={(ids) => replaceProps(withItemBlocksOrdered(section.props, fields, ids))}
                parentType={section.type}
                parentId={section.props.id}
              />
            ) : null}
            {zones.map((z) => (
              <SlotZoneList
                key={z.zone}
                zone={z.zone}
                label={zones.length > 1 ? z.label : null}
                items={z.items}
                add={z.add}
                itemLabel={z.itemLabel}
                parentId={section.props.id}
                parentName={name}
                depth={depth + 1}
              />
            ))}
          </motion.div>
        ) : null}
      </AnimatePresence>
      {copying ? (
        <CopyToPagesDialog section={section} name={name} onClose={() => setCopying(false)} />
      ) : null}
      {savingCopy ? (
        <SaveSectionDialog
          block={section}
          defaultName={name}
          onClose={() => setSavingCopy(false)}
        />
      ) : null}
    </motion.div>
  )
}

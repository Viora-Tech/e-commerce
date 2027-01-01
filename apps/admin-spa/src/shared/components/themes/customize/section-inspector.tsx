'use client'

import { SINGLE_SECTIONS, type TemplateSection } from '@commerce/core/theme'
import { AiIcon, ChevronLeftIcon, Copy, Eye, EyeOff } from '@commerce/ui/icons'
import { Puck } from '@puckeditor/core'
import { motion, useReducedMotion } from 'motion/react'
import type { MouseEvent } from 'react'
import { customizeContent } from '@/data/customize'
import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { blockApp } from '@/lib/customize-app-blocks'
import { requestAskAi } from '@/lib/customize-canvas-events'
import { deleteWithCollapse } from '@/lib/customize-canvas-motion'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { type CustomizeDoc, FOOTER_ZONE, HEADER_ZONE } from '@/lib/customize-doc'
import { sectionName } from '@/lib/customize-insert'
import { findItemBlock } from '@/lib/customize-item-blocks'
import { useCustomizePuck } from '@/lib/customize-puck'
import { sectionHandle } from '@/lib/customize-section-kinds'
import { blockLabel, findBlock, locateBlock, slotOwner } from '@/lib/customize-slots'
import { useLiquidBlocks } from '@/lib/customize-theme-context'
import AppBlockHead from './app-block-head'
import AppEmbedIcon from './app-embed-icon'
import HeaderLogoNote from './header-logo-note'
import ImportedSectionNote from './imported-section-note'
import InspectorEmpty from './inspector-empty'
import InspectorHead, { type InspectorAction } from './inspector-head'
import InspectorRemove from './inspector-remove'
import ItemBlockInspector from './item-block-inspector'
import LiquidBlockInspector from './liquid-block-inspector'
import PoliciesSourceNote from './policies-source-note'
import SectionIcon from './section-icon'
import ShowOnField from './show-on-field'

type SectionInspectorProps = {
  /** The open template's name ("Home page"), for the "Template · Home page" line. */
  page: string
}

/** The selected element on the canvas, found in the preview frame (for the collapse on remove). */
const canvasElement = (id: string): HTMLElement | null =>
  document
    .querySelector<HTMLIFrameElement>('iframe')
    ?.contentDocument?.querySelector<HTMLElement>(`[data-puck-component="${id}"]`) ?? null

/** The right panel for the selected section or block (Figma "Editor sidebars · Shopify copy",
 * frames 7 and 8, Shopify's section view): one head row with its glyph, name, ⋯ and × (where it
 * sits and its help in the name's tooltip), then its fields. The fields every section shares
 * follow under plain headers (`SectionSettingsGroups`); only Custom CSS stays folded. A red "Remove section" (or
 * "Remove block") closes the panel at the bottom. With nothing selected the layout hides the
 * panel (audit #128); `InspectorEmpty` is the fallback when it is shown anyway. Esc deselects
 * (`CustomizeHotkeys`). */
export default function SectionInspector({ page }: SectionInspectorProps) {
  // Hooks
  const copy = useCopy(customizeContent.inspector)
  const addCopy = useCopy(customizeContent.addSection)
  const tree = useCopy(customizeContent.tree)
  const panelCopy = useCopy(blockPanelsContent.shared)
  const selected = useCustomizePuck((s) => s.selectedItem)
  const components = useCustomizePuck((s) => s.config.components)
  const data = useCustomizePuck((s) => s.appState.data as unknown as CustomizeDoc)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const reducedMotion = useReducedMotion()
  const { focus } = useLiquidBlocks()

  // Event handlers
  const handleRemove = (e: MouseEvent<HTMLButtonElement>) => {
    if (!selected) return
    const located = locateBlock(data, selected.props.id)
    if (!located) return
    e.currentTarget.blur()
    deleteWithCollapse(dispatch, located, canvasElement(selected.props.id), reducedMotion === true)
  }
  const handleClose = () => dispatch({ type: 'setUi', ui: { itemSelector: null } })
  const handleDuplicate = () => {
    const located = selected ? locateBlock(data, selected.props.id) : null
    if (located)
      dispatch({ type: 'duplicate', sourceIndex: located.index, sourceZone: located.zone })
  }
  const handleProps = (props: TemplateSection['props']) => {
    const located = locateBlock(data, props.id)
    const block = findBlock(data, props.id)
    if (!located || !block) return
    dispatch({
      type: 'replace',
      destinationIndex: located.index,
      destinationZone: located.zone,
      data: { ...block, props },
    })
  }
  const handleToggleHidden = () => {
    const block = selected ? findBlock(data, selected.props.id) : null
    if (block) handleProps({ ...block.props, _hidden: block.props._hidden !== true })
  }

  // Early returns
  if (!selected) return <InspectorEmpty />

  // Render logic
  const component = components[selected.type]
  // A renamed section (or an imported one, named after its theme schema) shows its own name.
  const label = sectionName(selected, blockLabel(data, selected, components))
  const hasFields = Object.keys(component?.fields ?? {}).length > 0
  // An imported Shopify section names its file in the theme (`props.sectionType`).
  const liquidType =
    selected.type === 'LiquidSection' && typeof selected.props.sectionType === 'string'
      ? selected.props.sectionType
      : null
  // A block picked in Layers shows its own settings, with a way back to the section's.
  const blockFocus =
    liquidType && focus && focus.sectionId === selected.props.id ? focus.blockId : null
  const hasFocusedBlock =
    blockFocus !== null &&
    Array.isArray(selected.props.blocks) &&
    (selected.props.blocks as { id?: string }[]).some((b) => b.id === blockFocus)

  if (blockFocus && hasFocusedBlock) {
    return <LiquidBlockInspector section={selected} sectionLabel={label} blockId={blockFocus} />
  }
  // Our own section: one of its list items (an announcement, a slide) picked as a block.
  const itemFocus =
    !liquidType && focus && focus.sectionId === selected.props.id ? focus.blockId : null
  if (itemFocus && findItemBlock(selected.props, component?.fields, itemFocus)) {
    return <ItemBlockInspector section={selected} sectionLabel={label} blockId={itemFocus} />
  }

  const located = locateBlock(data, selected.props.id)
  // Inside another block's slot: a block, with the way back to what holds it under its name.
  const owner = located ? slotOwner(data, located.zone) : null
  const parent = owner ? findBlock(data, owner.id) : null
  const parentName = parent ? sectionName(parent, blockLabel(data, parent, components)) : ''
  const isBlock = owner !== null
  const context = isBlock
    ? panelCopy.inParent(label, parentName)
    : located?.zone === HEADER_ZONE
      ? copy.context.header
      : located?.zone === FOOTER_ZONE
        ? copy.context.footer
        : copy.context.template(page)
  const app = blockApp(selected.type)
  const locked = SINGLE_SECTIONS.has(selected.type)
  const hidden = selected.props._hidden === true
  const help = liquidType ? '' : (addCopy.descriptions[selected.type] ?? '')
  const actions: InspectorAction[] = [
    {
      label: copy.askForChanges,
      icon: AiIcon,
      onSelect: () => requestAskAi({ blockId: selected.props.id, label }),
    },
    ...(locked
      ? []
      : [
          { label: copy.duplicate, icon: Copy, onSelect: handleDuplicate },
          {
            label: hidden ? copy.show : copy.hide,
            icon: hidden ? Eye : EyeOff,
            onSelect: handleToggleHidden,
          },
        ]),
  ]

  return (
    <motion.section
      key={selected.props.id}
      initial={reducedMotion ? false : { opacity: 0, x: 8 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}
      className="flex min-h-0 flex-1 flex-col"
      aria-label={copy.label}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overscroll-contain p-4">
        <InspectorHead
          context={
            owner ? (
              <button
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'setUi',
                    ui: { itemSelector: { index: owner.index, zone: owner.zone } },
                  })
                }
                className={`-ml-1 flex items-center gap-1 rounded-md px-1 hover:text-foreground ${CHROME_FOCUS}`}
              >
                <ChevronLeftIcon aria-hidden className="size-3.5" />
                {tree.backToSection(parentName)}
              </button>
            ) : null
          }
          title={label}
          tooltip={[context, help].filter(Boolean).join(' · ') || undefined}
          icon={
            // An app block shows its app's logo; else the type's glyph, as in Shopify (no tile).
            app ? (
              <AppEmbedIcon appId={app.id} size={20} />
            ) : (
              <SectionIcon
                type={selected.type}
                handle={sectionHandle(selected)}
                className="size-4 shrink-0"
              />
            )
          }
          actions={actions}
          onClose={handleClose}
        >
          {app ? <AppBlockHead app={app} /> : null}
        </InspectorHead>
        {liquidType ? <ImportedSectionNote sectionType={liquidType} place="top" /> : null}
        {liquidType ? <PoliciesSourceNote names={[liquidType, label]} /> : null}
        {hasFields ? (
          <div className="[&>form]:flex [&>form]:flex-col [&>form]:gap-3.5">
            <Puck.Fields wrapFields={false} />
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
            <SectionIcon type={selected.type} handle={sectionHandle(selected)} tile="md" />
            <p className="text-caption font-normal text-muted-foreground">{copy.emptyFields}</p>
          </div>
        )}
        {liquidType ? <ImportedSectionNote sectionType={liquidType} place="bottom" /> : null}
        {selected.type === 'Header' ? <HeaderLogoNote /> : null}
        {/* The page needs its main section; an imported theme's draws its own markup. */}
        {locked || liquidType ? null : (
          <ShowOnField
            props={(findBlock(data, selected.props.id) ?? selected).props}
            fields={component?.fields as Record<string, unknown> | undefined}
            onChange={handleProps}
          />
        )}
      </div>
      {locked ? null : (
        <InspectorRemove
          label={isBlock ? copy.removeBlock : copy.removeSection}
          ariaLabel={copy.remove(label)}
          onRemove={handleRemove}
        />
      )}
    </motion.section>
  )
}

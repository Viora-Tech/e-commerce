'use client'

import { fieldVisible } from '@commerce/blocks/section-blocks'
import { Fragment, type ReactNode, useEffect, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { BlockListsProvider } from '@/lib/customize-block-lists'
import { panelFields } from '@/lib/customize-block-panels'
import { type FieldFocusRequest, onFieldFocus } from '@/lib/customize-canvas-events'
import { cardOptions } from '@/lib/customize-card-options'
import { sectionOf, sectionRuns } from '@/lib/customize-field-sections'
import { isElementStyleField, isSectionSettingsField } from '@/lib/customize-field-shape'
import { useClosedGroups } from '@/lib/customize-folds'
import { useCustomizePuck } from '@/lib/customize-puck'
import { boxOf } from '@/lib/customize-section-box'
import FoldedGroup from './folded-group'
import BlockPanel from './panels/block-panel'
import ProductCardOptions from './product-card-options'
import SectionBoxField from './section-box-field'
import SettingsGroup from './settings-group'

type InspectorFieldsProps = {
  /** Puck's rendered fields, keyed by field name (the `fields` override's `fields` prop, 0.24+). */
  fields: Partial<Record<string, ReactNode>>
}

type NamedField = [name: string, node: ReactNode]

/** Each field in a box-less wrapper the canvas can find it by (`data-inspector-field`). */
const marked = (items: NamedField[]) =>
  items.map(([name, node]) => (
    <div key={name} className="contents" data-inspector-field={name}>
      {node}
    </div>
  ))

/**
 * A canvas click's field, shown: scrolled to the middle with a short ring, then focused, or its
 * image picker opened.
 */
function showField(request: FieldFocusRequest, reducedMotion: boolean): void {
  const box = document.querySelector(`[data-inspector-field="${CSS.escape(request.field)}"]`)
  const first = box?.firstElementChild as HTMLElement | null | undefined
  if (!first) return
  first.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' })
  if (!reducedMotion) {
    first.animate(
      [
        { boxShadow: '0 0 0 2px var(--color-ring, currentColor)', borderRadius: '0.5rem' },
        { boxShadow: '0 0 0 2px transparent', borderRadius: '0.5rem' },
      ],
      { duration: 1200, easing: 'ease-out' },
    )
  }
  if (request.pickImage) {
    first.querySelector<HTMLElement>('[data-image-pick]')?.click()
    return
  }
  if (!request.focus) return
  first
    .querySelector<HTMLElement>('input:not([type="hidden"]), textarea, [contenteditable="true"]')
    ?.focus({ preventScroll: true })
}

/**
 * Puck's `fields` override: the wrapper around the selected component's fields, read from
 * Puck's `fields` map (field name to rendered field) rather than `children`, which since 0.24
 * is one opaque element (Puck's own layout) with nothing to filter by name. The section's own
 * fields come first, flat on the panel (Figma 1229:163); the shared Layout / Spacing / Style /
 * Advanced groups (one object field per component) follow as folded rows
 * (`SectionSettingsGroups`). Fields are matched by name from the component config.
 * A much used block (frames 92 to 101) starts with its own short panel (`BlockPanel`), and every
 * other field it has waits under one folded "More settings".
 */
export default function InspectorFields({ fields }: InspectorFieldsProps) {
  // Hooks
  const selected = useCustomizePuck((s) => s.selectedItem)
  const components = useCustomizePuck((s) => s.config.components)
  const selectedId = useCustomizePuck((s) => s.selectedItem?.props.id)
  const copy = useCopy(customizeContent.inspector)
  const panelCopy = useCopy(blockPanelsContent.shared)
  const { closed, set: setGroup, open: openGroup } = useClosedGroups(selected?.type ?? '')
  const [more, setMore] = useState(false)
  // A click on the canvas asks for one of this block's fields, opening the group it is folded in.
  useEffect(
    () =>
      onFieldFocus((request) => {
        if (request.blockId !== selectedId) return
        const fieldsOf = components[selected?.type ?? '']?.fields as
          | Record<string, unknown>
          | undefined
        const title = sectionOf(fieldsOf?.[request.field])
        if (title) openGroup(title)
        if (!panelFields(selected?.type)?.includes(request.field)) setMore(true)
        const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        // After the group has drawn its fields.
        requestAnimationFrame(() => showField(request, calm))
      }),
    [selectedId, components, selected?.type, openGroup],
  )

  // Render logic
  const config = Object.entries(components[selected?.type ?? '']?.fields ?? {})
  const advanced = new Set(
    config
      .filter(
        ([name, field]) =>
          isSectionSettingsField(field as never, name) || isElementStyleField(field as never, name),
      )
      .map(([name]) => name),
  )
  const configFields = Object.fromEntries(config)
  const props = (selected?.props ?? {}) as Record<string, unknown>
  // A setting that does not apply to the current choices hides (Shopify's `visible_if`).
  const shown = Object.entries(fields).filter(
    (entry): entry is NamedField =>
      entry[1] != null &&
      // The panel's own last row (`show-on-field.tsx`).
      entry[0] !== 'showOn' &&
      fieldVisible(configFields[entry[0]], props),
  )
  const inPanel = panelFields(selected?.type)
  const items = inPanel ? shown.filter(([name]) => !inPanel.includes(name)) : shown
  // A Blocks section's background, padding and animation are one control each (`box`): the
  // background takes its picture's place under Appearance, the other two close the panel.
  const own = items.flatMap(([name, node]): NamedField[] => {
    if (advanced.has(name)) return []
    const box = boxOf(configFields[name])
    if (!box) return [[name, node]]
    return name === 'backgroundImage' ? [[name, <SectionBoxField key={box} box={box} />]] : []
  })
  const closing = items.flatMap(([name]) => {
    const box = boxOf(configFields[name])
    return box && (name === 'paddingTop' || name === 'entranceAnimation' || name === 'customCss')
      ? [{ name, box }]
      : []
  })
  const shared = items.filter(([name]) => advanced.has(name))
  // Fields that name a section (the Blocks theme's) sit under Shopify-style titles.
  const runs = sectionRuns(own, ([name]) => sectionOf(configFields[name]))
  // A product grid's Card switches follow its columns (frame 59).
  const cardAfter = cardOptions(props)
    ? runs.findIndex((run) => run.items.some(([name]) => name === 'columns'))
    : -1

  const rest = (
    <>
      {own.length > 0 ? (
        // The section's lists are blocks in Layers: here they keep only "Use store content".
        <BlockListsProvider value={selected?.type !== 'LiquidSection'}>
          <div className="flex flex-col gap-3.5">
            {runs.map((run, i) => (
              <Fragment key={`run-${run.items[0]?.[0]}`}>
                {run.title ? (
                  <SettingsGroup
                    title={run.title}
                    first={i === 0}
                    open={!closed.includes(run.title)}
                    onOpenChange={(open) => setGroup(run.title ?? '', open)}
                  >
                    {marked(run.items)}
                  </SettingsGroup>
                ) : (
                  marked(run.items)
                )}
                {i === cardAfter ? (
                  <SettingsGroup
                    title={copy.card}
                    first={false}
                    open={!closed.includes(copy.card)}
                    onOpenChange={(open) => setGroup(copy.card, open)}
                  >
                    <ProductCardOptions />
                  </SettingsGroup>
                ) : null}
              </Fragment>
            ))}
            {closing.map(({ name, box }) => (
              <div
                key={name}
                data-inspector-field={name}
                // Custom CSS is a folded row, which draws its own line.
                className={box === 'css' ? undefined : 'border-t border-border pt-3.5'}
              >
                <SectionBoxField box={box} />
              </div>
            ))}
          </div>
        </BlockListsProvider>
      ) : null}
      {shared.length > 0 ? <div className="flex flex-col">{marked(shared)}</div> : null}
    </>
  )

  // One column with the fields' own gap between the section's fields and the folded rows, so
  // the last field (a list's "Add item" buttons, say) never touches the first row's line.
  return (
    <div className="flex flex-col gap-3.5">
      {inPanel && selected ? (
        <>
          <BlockPanel type={selected.type} fields={Object.fromEntries(shown)} />
          {items.length > 0 ? (
            <FoldedGroup title={panelCopy.more} open={more} onOpenChange={setMore}>
              {rest}
            </FoldedGroup>
          ) : null}
        </>
      ) : (
        rest
      )}
    </div>
  )
}

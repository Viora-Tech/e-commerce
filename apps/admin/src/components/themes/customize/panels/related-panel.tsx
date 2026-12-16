'use client'

import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { findInside, withSaved } from '@/lib/customize-block-panels'
import CustomizeSelectField from '../customize-select-field'
import ProductsField from '../products-field'
import SliderField from '../slider-field'
import PanelChoice from './panel-choice'
import PanelField, { type PanelFields } from './panel-field'

type RelatedPanelProps = { fields: PanelFields }

const SOURCES = [{ value: 'recommended' }, { value: 'related' }, { value: 'picked' }]
const LAYOUTS = [{ value: 'grid' }, { value: 'carousel' }]

/**
 * You may also like (frame 99): which products its grid shows, how many and how. The settings
 * are the Product grid's inside the section.
 */
export default function RelatedPanel({ fields }: RelatedPanelProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, patchBlock, reload } = useSelectedBlock()

  // Event handlers
  /** A change to which products show: the canvas loads them again. */
  const handleProducts = (values: Record<string, unknown>) => {
    patchBlock(gridId, values)
    reload(gridId)
  }

  // Early returns
  const grid = findInside(props.content, ['BlocksProductGrid'])
  const gridId = String(grid?.props.id)
  if (!grid) return <PanelField fields={fields} name="hideEmpty" />

  // Render logic
  const source = String(grid.props.source ?? 'collection')
  const layout = String(grid.props.layout ?? 'grid')
  const layouts: Record<string, string> = {
    grid: copy.shared.grid,
    carousel: copy.shared.carousel,
    row: copy.shared.row,
  }
  return (
    <>
      <CustomizeSelectField
        name="source"
        field={{
          label: copy.related.source,
          options: withSaved(SOURCES, source, (v) => copy.related.sources[v] ?? v),
        }}
        value={source}
        onChange={(next) => handleProducts({ source: next })}
      />
      {source === 'picked' ? (
        <ProductsField
          label={copy.products.list}
          value={String(grid.props.products ?? '')}
          onChange={(products) => handleProducts({ products })}
        />
      ) : null}
      <SliderField
        label={copy.related.count}
        value={Number(grid.props.limit ?? 4)}
        min={1}
        max={24}
        step={1}
        unit=""
        onChange={(limit) => handleProducts({ limit })}
      />
      <PanelChoice
        label={copy.shared.layout}
        value={layout}
        options={withSaved(LAYOUTS, layout, (v) => layouts[v] ?? v)}
        onChange={(next) => patchBlock(gridId, { layout: next })}
      />
      <PanelField fields={fields} name="hideEmpty" />
      {props.hideEmpty === true ? (
        <p className="text-xs leading-4 text-muted-foreground">{copy.related.hidden}</p>
      ) : null}
    </>
  )
}

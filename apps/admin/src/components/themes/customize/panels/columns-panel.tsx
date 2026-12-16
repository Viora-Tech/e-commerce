'use client'

import type { TemplateSection } from '@commerce/core/theme'
import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { columnsFor } from '@/lib/customize-block-panels'
import SliderField from '../slider-field'
import PanelChoice from './panel-choice'
import PanelField, { type PanelFields } from './panel-field'
import PanelSketches from './panel-sketches'

type ColumnsPanelProps = { fields: PanelFields }

const COUNTS = ['2', '3', '4']
const BAR = 'h-3.5 rounded-xs'
/** Two bars drawn to each ratio. */
const RATIOS = [
  { value: '1:1', bars: ['w-3', 'w-3'] },
  { value: '2:1', bars: ['w-5', 'w-2.5'] },
  { value: '1:2', bars: ['w-2.5', 'w-5'] },
] as const

/** Columns (frame 95): how many, how two share the row, the gap and what a phone does. */
export default function ColumnsPanel({ fields }: ColumnsPanelProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, components, patch } = useSelectedBlock()

  // Event handlers
  const handleCount = (value: string) => {
    const made = components.KitColumns?.defaultProps?.content as TemplateSection[] | undefined
    const column = made?.[0]
    const columns = Number(value)
    if (column) patch({ columns, content: columnsFor(props.content, columns, column) })
  }

  // Render logic
  const columns = Number(props.columns ?? 2)
  return (
    <>
      <PanelChoice
        label={copy.shared.columns}
        value={String(columns)}
        options={COUNTS.map((n) => ({ value: n, label: n }))}
        onChange={handleCount}
      />
      {/* Three and four columns are always the same width. */}
      {columns === 2 ? (
        <PanelSketches
          label={copy.columns.ratio}
          value={String(props.ratio ?? '1:1')}
          options={RATIOS.map(({ value, bars }) => ({
            value,
            label: copy.columns.ratios[value],
            sketch: (
              <>
                <span className={`${BAR} bg-muted-foreground/70 ${bars[0]}`} />
                <span className={`${BAR} bg-muted-foreground/35 ${bars[1]}`} />
              </>
            ),
          }))}
          onChange={(ratio) => patch({ ratio })}
        />
      ) : null}
      <SliderField
        label={copy.columns.gap}
        value={Number(props.gap ?? 0)}
        min={0}
        max={96}
        step={1}
        unit="px"
        onChange={(gap) => patch({ gap })}
      />
      <PanelField fields={fields} name="phone" />
    </>
  )
}

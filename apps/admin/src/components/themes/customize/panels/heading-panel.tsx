'use client'

import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { headingLevel, otherMainHeading, withSaved } from '@/lib/customize-block-panels'
import { sectionName } from '@/lib/customize-insert'
import CustomizeSelectField from '../customize-select-field'
import PanelChoice from './panel-choice'
import PanelField, { type PanelFields } from './panel-field'

type HeadingPanelProps = { fields: PanelFields }

const LEVELS = [{ value: 'h1' }, { value: 'h2' }, { value: 'h3' }]
const SIZES = [{ value: 'h4' }, { value: 'h3' }, { value: 'h2' }, { value: 'h1' }]

/**
 * Heading (frame 93): its words, how big it looks, and apart from that its level for search
 * engines, with a word about the page's one main heading.
 */
export default function HeadingPanel({ fields }: HeadingPanelProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, data, components, patch } = useSelectedBlock()

  // Helpers
  const nameOf = (tag: string) => (tag === 'p' ? copy.heading.paragraph : tag.toUpperCase())

  // Render logic
  const level = headingLevel(props)
  const size = String(props.size ?? 'h3')
  const sizes: Record<string, string> = {
    h4: copy.shared.small,
    h3: copy.shared.medium,
    h2: copy.shared.large,
    h1: copy.shared.extraLarge,
  }
  const other = level === 'h1' ? otherMainHeading(data, String(props.id)) : null
  return (
    <>
      <PanelField fields={fields} name="text" />
      <PanelChoice
        label={copy.heading.size}
        value={size}
        options={withSaved(SIZES, size, (v) => sizes[v] ?? nameOf(v))}
        // The level stays what it was: a bigger heading is not another main heading.
        onChange={(next) => patch({ size: next, level })}
      />
      <CustomizeSelectField
        name="level"
        field={{ label: copy.heading.level, options: withSaved(LEVELS, level, nameOf) }}
        value={level}
        onChange={(next) => patch({ level: next })}
      />
      <PanelChoice
        label={copy.heading.align}
        value={String(props.alignment ?? 'left')}
        options={[
          { value: 'left', label: copy.shared.left },
          { value: 'center', label: copy.shared.center },
          { value: 'right', label: copy.shared.right },
        ]}
        onChange={(alignment) => patch({ alignment })}
      />
      {level === 'h1' ? (
        <p className="text-xs leading-4 text-muted-foreground">
          {other
            ? copy.heading.taken(sectionName(other, components[other.type]?.label ?? other.type))
            : copy.heading.main}
        </p>
      ) : null}
    </>
  )
}

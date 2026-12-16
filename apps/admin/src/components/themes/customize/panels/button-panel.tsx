'use client'

import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { withSaved } from '@/lib/customize-block-panels'
import PanelChoice from './panel-choice'
import PanelField, { type PanelFields } from './panel-field'

type ButtonPanelProps = { fields: PanelFields }

const STYLES = [{ value: 'default' }, { value: 'outline' }, { value: 'link' }]

/** Button (frame 92): its words, its link, how it looks and how wide it is. */
export default function ButtonPanel({ fields }: ButtonPanelProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, patch } = useSelectedBlock()

  // Event handlers
  // Full fills the button itself, so its group has to give it the whole row first.
  const handleWidth = (next: string) =>
    patch(next === 'full' ? { full: true, width: 'fill' } : { full: undefined, width: 'fit' })

  // Render logic
  return (
    <>
      <PanelField fields={fields} name="label" />
      <PanelField fields={fields} name="href" />
      <PanelChoice
        label={copy.shared.style}
        value={String(props.variant ?? 'default')}
        options={withSaved(
          STYLES,
          String(props.variant ?? 'default'),
          (v) => copy.button.styles[v] ?? v,
        )}
        onChange={(variant) => patch({ variant })}
      />
      <PanelChoice
        label={copy.shared.width}
        value={props.full === true ? 'full' : 'fit'}
        options={[
          { value: 'fit', label: copy.shared.fit },
          { value: 'full', label: copy.button.full },
        ]}
        onChange={handleWidth}
      />
      <PanelField fields={fields} name="newTab" />
    </>
  )
}

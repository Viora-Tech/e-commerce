'use client'

import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { evenPadding } from '@/lib/customize-block-panels'
import FieldFrame from '../field-frame'
import SliderField from '../slider-field'
import PanelChoice from './panel-choice'
import PanelField, { type PanelFields } from './panel-field'

type GroupPanelProps = { fields: PanelFields }

const TITLE = 'text-caption font-semibold text-foreground'

/** Group (frame 94): how its blocks sit, then its colours and one padding for every side. */
export default function GroupPanel({ fields }: GroupPanelProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, patch } = useSelectedBlock()

  // Render logic
  const padding = evenPadding(props.padding)
  return (
    <>
      <h3 className={TITLE}>{copy.shared.layout}</h3>
      <PanelField fields={fields} name="direction" />
      <PanelChoice
        label={copy.group.align}
        value={String(props.align ?? 'stretch')}
        options={[
          { value: 'start', label: copy.shared.left },
          { value: 'center', label: copy.shared.center },
          { value: 'end', label: copy.shared.right },
          { value: 'stretch', label: copy.shared.stretch },
        ]}
        onChange={(align) => patch({ align })}
      />
      <SliderField
        label={copy.group.gap}
        value={Number(props.gap ?? 0)}
        min={0}
        max={200}
        step={1}
        unit="px"
        onChange={(gap) => patch({ gap })}
      />
      <PanelChoice
        label={copy.shared.width}
        value={String(props.width ?? 'fit')}
        options={[
          { value: 'fit', label: copy.shared.fit },
          { value: 'fill', label: copy.group.fill },
        ]}
        onChange={(width) => patch({ width })}
      />
      <h3 className={`${TITLE} border-t border-border pt-3.5`}>{copy.group.colour}</h3>
      <PanelField fields={fields} name="scheme" />
      {padding === null ? (
        <FieldFrame label={copy.group.padding} compact>
          <span className="text-caption text-muted-foreground">{copy.group.mixed}</span>
        </FieldFrame>
      ) : (
        <SliderField
          label={copy.group.padding}
          value={padding}
          min={0}
          max={200}
          step={1}
          unit="px"
          onChange={(n) => patch({ padding: { top: n, bottom: n, left: n, right: n } })}
        />
      )}
    </>
  )
}

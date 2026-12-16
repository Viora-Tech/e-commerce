'use client'

import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { evenPadding } from '@/lib/customize-block-panels'
import CustomizeSelectField from '../customize-select-field'
import FieldFrame from '../field-frame'
import SliderField from '../slider-field'
import PanelChoice from './panel-choice'

type Option = { label: string; value: string }

/** Stands for no scheme of its own: the colours around the group. */
const INHERIT = 'inherit'
const TITLE = 'text-caption font-semibold text-foreground'

/** Group (frame 94): how its blocks sit, then its colours and one padding for every side. */
export default function GroupPanel() {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, components, patch } = useSelectedBlock()

  // Render logic
  const padding = evenPadding(props.padding)
  const field = components.BlocksGroup?.fields?.scheme as { options?: Option[] } | undefined
  const schemes = [
    { label: copy.group.inherit, value: INHERIT },
    ...(field?.options ?? []).filter((o) => o.value),
  ]
  return (
    <>
      <h3 className={TITLE}>{copy.shared.layout}</h3>
      <PanelChoice
        label={copy.group.direction}
        value={String(props.direction ?? 'column')}
        options={[
          { value: 'row', label: copy.shared.row },
          { value: 'column', label: copy.group.column },
        ]}
        onChange={(direction) => patch({ direction })}
      />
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
      <CustomizeSelectField
        name="scheme"
        field={{ label: copy.group.scheme, options: schemes }}
        value={String(props.scheme || INHERIT)}
        onChange={(next) => patch({ scheme: next === INHERIT ? undefined : next })}
      />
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

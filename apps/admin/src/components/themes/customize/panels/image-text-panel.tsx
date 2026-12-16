'use client'

import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { findInside } from '@/lib/customize-block-panels'
import ImageField from '../image-field'
import PanelChoice from './panel-choice'
import PanelField, { type PanelFields } from './panel-field'
import PanelSketches from './panel-sketches'

type ImageTextPanelProps = { fields: PanelFields }

const PICTURE = <span key="picture" className="h-3.5 w-4 rounded-xs bg-muted-foreground/70" />
const WORDS = (
  <span key="words" className="flex w-3 flex-col gap-0.5">
    <span className="h-0.5 w-full rounded-full bg-muted-foreground/50" />
    <span className="h-0.5 w-2/3 rounded-full bg-muted-foreground/50" />
  </span>
)

/** Image with text (frame 101): the picture, its side, its share of the row and its height. */
export default function ImageTextPanel({ fields }: ImageTextPanelProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, patch, patchBlock } = useSelectedBlock()

  // Render logic
  const picture = findInside(props.content, ['BlocksImage'])
  return (
    <>
      {picture ? (
        <ImageField
          value={picture.props.image}
          onChange={(image) => patchBlock(picture.props.id, { image })}
        />
      ) : null}
      <PanelSketches
        label={copy.imageText.side}
        value={String(props.imageSide ?? 'left')}
        options={[
          { value: 'left', label: copy.shared.left, sketch: [PICTURE, WORDS] },
          { value: 'right', label: copy.shared.right, sketch: [WORDS, PICTURE] },
        ]}
        onChange={(imageSide) => patch({ imageSide })}
      />
      <PanelChoice
        label={copy.shared.width}
        value={String(props.split ?? '50')}
        options={['40', '50', '60'].map((n) => ({ value: n, label: `${n}%` }))}
        onChange={(split) => patch({ split })}
      />
      <PanelChoice
        label={copy.shared.height}
        value={String(props.pictureHeight ?? 'fit')}
        options={[
          { value: 'fit', label: copy.shared.fit },
          { value: 'small', label: copy.shared.small },
          { value: 'medium', label: copy.shared.medium },
          { value: 'large', label: copy.shared.large },
        ]}
        onChange={(height) => patch({ pictureHeight: height === 'fit' ? undefined : height })}
      />
      <PanelField fields={fields} name="pictureFirst" />
    </>
  )
}

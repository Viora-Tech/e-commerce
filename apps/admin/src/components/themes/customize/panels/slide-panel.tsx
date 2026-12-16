'use client'

import type { TemplateSection } from '@commerce/core/theme'
import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { sectionName } from '@/lib/customize-insert'
import { rowDetail } from '@/lib/customize-row-detail'
import SectionIcon from '../section-icon'
import PanelBlocks from './panel-blocks'
import PanelField, { type PanelFields } from './panel-field'

type SlidePanelProps = { fields: PanelFields }

/** A slide (frame 97): its picture or film, then its heading, text and button to open. */
export default function SlidePanel({ fields }: SlidePanelProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, components, openBlock, reorder } = useSelectedBlock()

  // Helpers
  const titleOf = (block: TemplateSection) => {
    const name = sectionName(block, components[block.type]?.label ?? block.type)
    const detail = rowDetail(name, block, null)
    return detail ? `${name} · ${detail}` : name
  }

  // Render logic
  const blocks = (Array.isArray(props.content) ? props.content : []) as TemplateSection[]
  return (
    <>
      <PanelField fields={fields} name="video" />
      <PanelField fields={fields} name="mobileVideo" />
      <PanelField fields={fields} name="image" />
      {blocks.length > 0 ? (
        <PanelBlocks
          label={copy.slide.content}
          titled
          rows={blocks.map((block) => ({
            id: block.props.id,
            title: titleOf(block),
            icon: (
              <SectionIcon type={block.type} className="size-3.5 shrink-0 text-muted-foreground" />
            ),
            hidden: block.props._hidden === true,
          }))}
          onReorder={(before, after) => reorder(String(props.id), before, after)}
          onOpen={openBlock}
        />
      ) : null}
    </>
  )
}

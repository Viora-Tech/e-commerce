'use client'

import type { TemplateSection } from '@commerce/core/theme'
import { blockPanelsContent } from '@/data/customize-block-panels'
import { useCopy } from '@/hooks/use-copy'
import { useSelectedBlock } from '@/hooks/use-selected-block'
import { withSaved } from '@/lib/customize-block-panels'
import { openTabOnCanvas } from '@/lib/customize-canvas-tabs'
import SectionIcon from '../section-icon'
import PanelBlocks from './panel-blocks'
import PanelChoice from './panel-choice'
import PanelField, { type PanelFields } from './panel-field'

type TabsPanelProps = { fields: PanelFields }

const LOOKS = [{ value: 'underline' }, { value: 'pills' }]

/** Tabs (frame 96): the tabs themselves, how their names look, and whether the first is open. */
export default function TabsPanel({ fields }: TabsPanelProps) {
  // Hooks
  const copy = useCopy(blockPanelsContent)
  const { props, patch, openBlock, addCopy, reorder, reload } = useSelectedBlock()

  // Event handlers
  const handleOpen = (tabId: string, index: number) => {
    openTabOnCanvas(id, index)
    openBlock(tabId)
  }
  const handleAdd = () => {
    const label = copy.tabs.fallback(tabs.length + 1)
    addCopy(id, { type: 'KitTab', props: { id: '', label, content: [], gap: 16 } }, tabs.length)
    // The names on the canvas are read from the tabs.
    reload(id)
  }
  const handleReorder = (before: string[], after: string[]) => {
    reorder(id, before, after)
    reload(id)
  }

  // Render logic
  const id = String(props.id)
  const tabs = (Array.isArray(props.content) ? props.content : []) as TemplateSection[]
  const look = String(props.look ?? 'pills')
  return (
    <>
      <PanelBlocks
        label={copy.tabs.list}
        titled
        rows={tabs.map((tab, i) => ({
          id: tab.props.id,
          title: String(tab.props.label || copy.tabs.fallback(i + 1)),
          icon: <SectionIcon type="KitTab" className="size-3.5 shrink-0 text-muted-foreground" />,
          hidden: tab.props._hidden === true,
        }))}
        addLabel={copy.tabs.add}
        onAdd={handleAdd}
        onReorder={handleReorder}
        onOpen={handleOpen}
      />
      <PanelChoice
        label={copy.shared.style}
        value={look}
        options={withSaved(LOOKS, look, (v) => copy.tabs.looks[v] ?? v)}
        onChange={(next) => patch({ look: next })}
      />
      <PanelField fields={fields} name="openFirst" />
    </>
  )
}

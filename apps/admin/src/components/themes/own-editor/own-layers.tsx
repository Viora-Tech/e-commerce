'use client'

import { ScrollArea } from '@commerce/ui/shadcn/scroll-area'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_GROUP_LABEL } from '@/lib/customize-chrome'
import { useEditor, useEditorValue, useOwnConfig } from '@/lib/own-editor/use-editor'
import OwnAddMenu from './own-add-menu'
import OwnLayerList from './own-layer-list'

type OwnLayersProps = {
  /** The canvas asked to add after (or before) a section: open its group's picker there. */
  className?: string | undefined
}

const GROUPS = ['header', 'main', 'footer'] as const

/**
 * The Sections panel: Header, Template and Footer, each its sections in page order (Shopify's
 * Layers), with "Add section" under each. Every row reads its own node from the editor, so an
 * edit re-renders only the rows it changed.
 */
export default function OwnLayers({ className }: OwnLayersProps) {
  // Hooks
  const editor = useEditor()
  const config = useOwnConfig()
  const copy = useCopy(ownEditorContent.layers)
  const parts = useEditorValue((_, e) => e.doc.parts)

  // Event handlers
  const handleAdd = (part: string, type: string) => {
    const root = parts[part]
    if (!root) return
    const at = editor.node(root)?.slots.content?.length ?? 0
    // A new footer section goes at the end; on the page, at the end too (Shopify's default).
    editor.select(editor.insert(root, 'content', at, { type, props: config.defaultsOf(type) }))
  }

  // Render logic
  const titles = { header: copy.header, main: copy.template, footer: copy.footer }
  return (
    <ScrollArea className={className}>
      <div className="flex flex-col gap-4 p-2">
        {GROUPS.map((part) => {
          const root = parts[part]
          if (!root) return null
          return (
            <section key={part} aria-label={titles[part]} className="flex flex-col gap-0.5">
              <h3 className={`${CHROME_GROUP_LABEL} px-2 pb-1`}>{titles[part]}</h3>
              <OwnLayerList parent={root} slot="content" depth={0} />
              <OwnAddMenu
                label={copy.addSection}
                choices={config.addable(part)}
                onPick={(type) => handleAdd(part, type)}
              />
            </section>
          )
        })}
      </div>
    </ScrollArea>
  )
}

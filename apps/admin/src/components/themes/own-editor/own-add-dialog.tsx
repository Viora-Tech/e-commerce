'use client'

import { CommandDialog } from '@commerce/ui/shadcn/command'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import type { AddTarget } from '@/lib/own-editor/add-target'
import { useEditor, useOwnConfig } from '@/lib/own-editor/use-editor'
import OwnAddList from './own-add-list'

type OwnAddDialogProps = {
  /** Where the canvas "+" asked to add; null when closed. */
  target: AddTarget | null
  onClose: () => void
}

/** The canvas "+": what that group can take, added at that place and opened. */
export default function OwnAddDialog({ target, onClose }: OwnAddDialogProps) {
  // Hooks
  const editor = useEditor()
  const config = useOwnConfig()
  const copy = useCopy(ownEditorContent.layers)

  // Event handlers
  const handlePick = (type: string) => {
    if (target)
      editor.select(
        editor.insert(target.root, target.slot, target.index, {
          type,
          props: config.defaultsOf(type),
        }),
      )
    onClose()
  }

  // Render logic
  return (
    <CommandDialog
      open={target !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={copy.addSection}
      description={copy.search}
    >
      {target ? <OwnAddList choices={config.addable(target.part)} onPick={handlePick} /> : null}
    </CommandDialog>
  )
}

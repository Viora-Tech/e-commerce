'use client'

import { RichTextMenu } from '@puckeditor/core'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import {
  availableControls,
  type RichtextControl,
  type RichtextEditor,
  runControl,
} from '@/lib/richtext-controls'

type RichtextFormatControlsProps = {
  editor: RichtextEditor
  readOnly: boolean
  controls: RichtextControl[]
}

/**
 * The text menus' formatting buttons in Hugeicons glyphs (the editor's icon set), in place of
 * Puck's built-in ones: Puck's `RichTextMenu.Control` with our icon, and only the commands the
 * field's editor actually has (a field without lists shows no list buttons).
 */
export default function RichtextFormatControls({
  editor,
  readOnly,
  controls,
}: RichtextFormatControlsProps) {
  // Hooks
  const copy = useCopy(customizeContent.toolbar.formatting)

  return (
    <>
      {availableControls(editor, controls).map(({ key, command, mark, icon: Icon }) => (
        <RichTextMenu.Control
          key={key}
          title={copy[key]}
          icon={<Icon aria-hidden weight="regular" />}
          active={mark ? editor?.isActive(mark) === true : false}
          disabled={readOnly || !editor}
          onClick={(e) => {
            e.preventDefault()
            runControl(editor, command)
          }}
        />
      ))}
    </>
  )
}

'use client'

import { CheckIcon, MoreHorizontal, RotateCcw } from '@commerce/ui/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useRef } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import {
  availableControls,
  headingLevels,
  MORE_CONTROLS,
  type RichtextEditor,
  runControl,
} from '@/lib/richtext-controls'

type RichtextMoreMenuProps = { editor: RichtextEditor; readOnly: boolean }

/**
 * The panel text box's "More formatting" menu: everything Figma frame 58's short toolbar leaves
 * out (headings, underline, strikethrough, numbered list, quote, divider line, clear), so no
 * field loses a format it had.
 */
export default function RichtextMoreMenu({ editor, readOnly }: RichtextMoreMenuProps) {
  // Hooks
  const copy = useCopy(customizeContent.toolbar)
  /** Something was chosen: the caret is already back in the text, so the menu must not take it. */
  const chosen = useRef(false)

  // Event handlers
  const run = (action: () => void) => () => {
    chosen.current = true
    action()
  }
  const handleHeading = (next: string) => {
    chosen.current = true
    const level = Number(next)
    // `setNode` rather than `toggleHeading`: the same choice twice keeps it.
    const chain = editor?.chain().focus()
    if (level) chain?.setNode('heading', { level }).run()
    else chain?.setNode('paragraph').run()
  }
  const handleClosed = () => {
    const keep = chosen.current
    chosen.current = false
    return !keep
  }

  // Render logic
  const levels = headingLevels(editor)
  const current = levels.find((level) => editor?.isActive('heading', { level })) ?? 0

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={readOnly || !editor}
        aria-label={copy.moreFormatting}
        title={copy.moreFormatting}
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44" finalFocus={handleClosed}>
        {levels.length > 0 ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{copy.heading}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={String(current)} onValueChange={handleHeading}>
                <DropdownMenuRadioItem value="0" closeOnClick>
                  {copy.paragraph}
                </DropdownMenuRadioItem>
                {levels.map((level) => (
                  <DropdownMenuRadioItem key={level} value={String(level)} closeOnClick>
                    {copy.headingLevel(level)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        {availableControls(editor, MORE_CONTROLS).map(({ key, command, mark, icon: Icon }) => (
          <DropdownMenuItem key={key} onClick={run(() => runControl(editor, command))}>
            <Icon aria-hidden />
            {copy.formatting[key]}
            {mark && editor?.isActive(mark) ? <CheckIcon aria-hidden className="ml-auto" /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={run(() => editor?.chain().focus().unsetAllMarks().run())}>
          <RotateCcw aria-hidden />
          {copy.clearFormatting}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

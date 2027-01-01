'use client'

import { Undo } from '@commerce/ui/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { type MouseEvent, useEffect, useRef, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { type UndoStep, useUndoSteps } from '@/lib/use-undo-steps'

type UndoStepsButtonProps = {
  className: string
}

/** How long a press is before it is a long one. */
const LONG_PRESS_MS = 450

/**
 * Undo (Figma "Editor sidebars · Shopify copy", frame 90): a click steps back once, as ever; a
 * long press or a right-click lists the last steps in plain words, page edits and Theme settings
 * alike. Choosing one goes back to just after it, so the top one is where you are; Redo brings
 * the later ones back.
 */
export default function UndoStepsButton({ className }: UndoStepsButtonProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar)
  const words = useCopy(customizeContent.undoSteps)
  const { history, readSteps } = useUndoSteps()
  const [steps, setSteps] = useState<UndoStep[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** The press that opened the list also ends in a click: that one must not undo or close it. */
  const held = useRef(false)
  useEffect(() => () => clearTimeout(timer.current), [])

  // Event handlers
  const handleOpen = () => setSteps(readSteps())

  const handlePress = () => {
    held.current = false
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      held.current = true
      handleOpen()
    }, LONG_PRESS_MS)
  }

  const handleRelease = () => clearTimeout(timer.current)

  const handleClick = () => {
    if (held.current) held.current = false
    else history.back()
  }

  const handleContextMenu = (e: MouseEvent) => {
    e.preventDefault()
    handleRelease()
    handleOpen()
  }

  const handleChoose = (step: UndoStep) => {
    for (let i = 0; i < step.back; i++) history.back()
  }

  return (
    <span className="relative flex">
      <button
        type="button"
        onClick={handleClick}
        onPointerDown={(e) => e.button === 0 && handlePress()}
        onPointerUp={handleRelease}
        onPointerLeave={handleRelease}
        onPointerCancel={handleRelease}
        onContextMenu={handleContextMenu}
        disabled={!history.hasPast}
        aria-label={copy.undo}
        aria-haspopup="menu"
        title={words.hint}
        className={className}
      >
        <Undo aria-hidden weight="regular" />
      </button>
      <DropdownMenu
        open={steps !== null}
        onOpenChange={(open) => {
          if (!open && !held.current) setSteps(null)
        }}
      >
        {/* Where the list hangs from; the button itself keeps its plain click. */}
        <DropdownMenuTrigger
          nativeButton={false}
          render={
            <span aria-hidden tabIndex={-1} className="pointer-events-none absolute inset-0" />
          }
        />
        <DropdownMenuContent align="start" sideOffset={8} className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{words.title}</DropdownMenuLabel>
            {(steps ?? []).map((step) => (
              <DropdownMenuItem
                key={step.id}
                onClick={() => handleChoose(step)}
                className="justify-between gap-3"
              >
                <span className="min-w-0 truncate">{step.label}</span>
                {step.minutes === null ? null : (
                  <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
                    {words.when(step.minutes)}
                  </span>
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

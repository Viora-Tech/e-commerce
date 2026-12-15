'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTitle } from '@commerce/ui/shadcn/popover'
import { useEffect, useRef, useState } from 'react'
import { customizeTipsContent } from '@/data/customize-tips'
import { useCopy } from '@/hooks/use-copy'
import { TIP_STEPS, type TipStep, type EditorTips as Tips } from '@/lib/customize-tips'

type EditorTipsProps = { tips: Tips }

/** Where each tip sits beside its target, and its little arrow pointing back at it. */
const PLACES: Record<TipStep, { side: 'right' | 'left' | 'bottom'; align: 'start' | 'end' }> = {
  sections: { side: 'right', align: 'start' },
  settings: { side: 'left', align: 'start' },
  save: { side: 'bottom', align: 'end' },
}
const ARROWS: Record<TipStep, string> = {
  sections: 'before:top-4 before:-left-1',
  settings: 'before:top-4 before:-right-1',
  save: 'before:-top-1 before:right-6',
}

/**
 * One of the editor's three first-visit tips (Figma "Editor sidebars · Shopify copy", frame 77):
 * a small dark card with an arrow at the sections list, the settings panel or Save, which wears a
 * dark outline meanwhile; "1 of 3", Skip and Next.
 */
export default function EditorTips({ tips, tips: { step } }: EditorTipsProps) {
  // Hooks
  const copy = useCopy(customizeTipsContent)
  const nextRef = useRef<HTMLButtonElement>(null)
  const [target, setTarget] = useState<Element | null>(null)
  const [box, setBox] = useState<DOMRect | null>(null)
  // The outline follows its target: the settings panel slides open as its tip shows.
  useEffect(() => {
    const el = step ? document.querySelector(`[data-tip="${step}"]`) : null
    setTarget(el)
    if (!el) return
    const measure = () => setBox(el.getBoundingClientRect())
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [step])

  // Early returns
  if (!step || !target) return null

  // Render logic
  const at = TIP_STEPS.indexOf(step)
  const last = at === TIP_STEPS.length - 1
  return (
    <>
      {box && box.width > 0 ? (
        <div
          aria-hidden
          style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
          className="pointer-events-none fixed z-40 rounded-lg border-2 border-foreground"
        />
      ) : null}
      <Popover
        open
        onOpenChange={(_, details) => {
          if (details.reason === 'escape-key') tips.end()
        }}
      >
        <PopoverContent
          key={step}
          anchor={target}
          {...PLACES[step]}
          sideOffset={10}
          alignOffset={step === 'save' ? 0 : 12}
          collisionPadding={16}
          initialFocus={nextRef}
          className={cn(
            'w-[16.25rem] gap-2 overflow-visible rounded-[0.625rem] border-0 bg-ink-strong! p-3.5 text-background before:absolute before:size-2.5 before:rotate-45 before:bg-ink-strong',
            ARROWS[step],
          )}
        >
          <PopoverTitle className="text-caption leading-5 font-semibold">
            {copy[step].title}
          </PopoverTitle>
          <p className="text-xs leading-[1.0625rem] text-background/75">{copy[step].body}</p>
          <div className="flex items-center gap-1.5 pt-1">
            <span className="mr-auto text-xs text-background/60 tabular-nums">
              {copy.count(at + 1, TIP_STEPS.length)}
            </span>
            {last ? null : (
              <Button
                variant="ghost"
                size="sm"
                onClick={tips.end}
                className="text-background hover:bg-background/15 hover:text-background"
              >
                {copy.skip}
              </Button>
            )}
            <Button
              ref={nextRef}
              variant="ghost"
              size="sm"
              onClick={tips.next}
              className="bg-background text-foreground hover:bg-background/90"
            >
              {last ? copy.done : copy.next}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}

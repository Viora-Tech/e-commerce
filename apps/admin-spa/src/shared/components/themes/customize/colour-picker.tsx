'use client'

import { cn } from '@commerce/ui/lib/utils'
import { type KeyboardEvent, type PointerEvent, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { type Hsv, hexToHsv, hsvToHex, normaliseHex } from '@/lib/customize-colour'
import { useThemePreview } from '@/lib/customize-theme-context'

type ColourPickerProps = {
  /** `#RRGGBB`, or '' for none yet. */
  value: string
  onChange: (hex: string) => void
}

/** The most theme colours offered as dots: one row of the 15rem popover, ten equal columns. */
const MAX_DOTS = 10

const clamp = (n: number) => Math.min(1, Math.max(0, n))

/** Where a pointer sits in an element, 0–1 across and down. */
function spot(e: PointerEvent<HTMLElement>) {
  const r = e.currentTarget.getBoundingClientRect()
  return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }
}

/**
 * The colour popover's body (frame 32): a saturation and brightness square, a hue strip, the
 * code box with its swatch, then "Theme colours", the colours this theme already uses as dots,
 * so the same blue is picked again instead of retyped. Arrow keys move the square and the strip.
 */
export default function ColourPicker({ value, onChange }: ColourPickerProps) {
  // Hooks
  const copy = useCopy(customizeContent.colourField)
  const theme = useThemePreview()
  // The hue is kept apart so a grey (no hue of its own) keeps the strip where it was.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value || '#000000'))
  const [draft, setDraft] = useState<string | null>(null)

  // Helpers
  const set = (next: Hsv) => {
    setHsv(next)
    setDraft(null)
    onChange(hsvToHex(next))
  }
  // Event handlers
  const handleSquare = (e: PointerEvent<HTMLDivElement>) => {
    if (e.type === 'pointermove' && e.buttons !== 1) return
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId)
    const { x, y } = spot(e)
    set({ ...hsv, s: x, v: 1 - y })
  }
  const handleHue = (e: PointerEvent<HTMLDivElement>) => {
    if (e.type === 'pointermove' && e.buttons !== 1) return
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId)
    set({ ...hsv, h: spot(e).x * 360 })
  }
  const handleSquareKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.01
    const moves: Record<string, Partial<Hsv>> = {
      ArrowLeft: { s: clamp(hsv.s - step) },
      ArrowRight: { s: clamp(hsv.s + step) },
      ArrowUp: { v: clamp(hsv.v + step) },
      ArrowDown: { v: clamp(hsv.v - step) },
    }
    const move = moves[e.key]
    if (!move) return
    e.preventDefault()
    set({ ...hsv, ...move })
  }
  const handleHueKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 1
    const delta = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
    if (!delta) return
    e.preventDefault()
    set({ ...hsv, h: (hsv.h + delta + 360) % 360 })
  }
  const handleText = (text: string) => {
    const hex = normaliseHex(text)
    if (hex) {
      setHsv(hexToHsv(hex))
      setDraft(null)
      onChange(hex)
      return
    }
    setDraft(text)
  }
  const handleDot = (hex: string) => {
    setHsv(hexToHsv(hex))
    setDraft(null)
    onChange(hex.toUpperCase())
  }

  // Render logic
  const themeColours = theme
    ? [
        ...new Set(
          theme.schemes.flatMap((s) => [s.background, s.text, s.button, s.accent, s.surface]),
        ),
      ]
        .filter((c): c is string => typeof c === 'string' && normaliseHex(c) !== null)
        .slice(0, MAX_DOTS)
    : []
  const hex = hsvToHex(hsv)
  const hueColour = hsvToHex({ h: hsv.h, s: 1, v: 1 })
  return (
    <div className="flex flex-col gap-3">
      <div
        role="slider"
        tabIndex={0}
        aria-label={copy.square}
        aria-valuetext={hex}
        aria-valuenow={Math.round(hsv.s * 100)}
        onPointerDown={handleSquare}
        onPointerMove={handleSquare}
        onKeyDown={handleSquareKey}
        className={cn('relative h-36 touch-none rounded-lg', CHROME_FOCUS)}
        style={{
          backgroundColor: hueColour,
          backgroundImage:
            'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)',
        }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-sm ring-1 ring-black/30"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }}
        />
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={copy.hue}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        onPointerDown={handleHue}
        onPointerMove={handleHue}
        onKeyDown={handleHueKey}
        className={cn('relative h-2.5 touch-none rounded-full', CHROME_FOCUS)}
        style={{
          backgroundImage: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
        }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-sm ring-1 ring-black/30"
          style={{ left: `${(hsv.h / 360) * 100}%`, backgroundColor: hueColour }}
        />
      </div>
      <span className="flex h-8 items-center gap-2 rounded-lg border border-input bg-input-surface px-2 shadow-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <span
          aria-hidden
          className="size-4 shrink-0 rounded-[0.25rem] border border-border"
          style={{ backgroundColor: value || hex }}
        />
        <input
          value={draft ?? (value || hex)}
          onChange={(e) => handleText(e.target.value)}
          onBlur={() => setDraft(null)}
          aria-label={copy.hex}
          aria-invalid={draft !== null || undefined}
          title={draft !== null ? copy.invalid : undefined}
          spellCheck={false}
          maxLength={7}
          className="h-full min-w-0 flex-1 bg-transparent text-caption text-foreground uppercase tabular-nums outline-none aria-invalid:text-danger"
        />
      </span>
      {themeColours.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <p className="text-xs text-muted-foreground">{copy.themeColours}</p>
          <div className="grid grid-cols-10 gap-1">
            {themeColours.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => handleDot(c)}
                aria-label={copy.pickColour(c.toUpperCase())}
                title={c.toUpperCase()}
                className={cn(
                  'aspect-square w-full rounded-full border border-border',
                  c.toUpperCase() === (value || hex) && 'ring-2 ring-foreground ring-offset-1',
                  CHROME_FOCUS,
                )}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

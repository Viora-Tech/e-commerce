'use client'

import { safeColour } from '@commerce/blocks/element-style'
import { cn } from '@commerce/ui/lib/utils'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { SWATCH_CHIP, swatchChipState } from '@/lib/customize-field-styles'
import { useThemePreview } from '@/lib/customize-theme-context'
import FieldFrame from './field-frame'
import ImageField from './image-field'
import SettingsSegmented from './settings-segmented'
import SliderField from './slider-field'
import SwatchRow from './swatch-row'

type BackgroundImage = { url?: string; alt?: string }

type BackgroundFieldProps = {
  colour: string
  image: BackgroundImage
  /** 0 to `maxOverlay`; undefined when this section has no overlay setting. */
  overlay: number | undefined
  maxOverlay: number
  /** Colour, picture and overlay, several of them in one edit (one undo step). */
  onPatch: (patch: Record<string, unknown>) => void
}

type Mode = 'none' | 'colour' | 'image'

/** The theme colours stored by name (`SECTION_BACKGROUND_TOKENS`): they follow scheme and mode. */
const TOKENS = ['background', 'ink', 'brand'] as const

/** What is saved decides; the choice just made stands in only while nothing is saved yet. */
const modeOf = (colour: string, image: BackgroundImage, picked: Mode): Mode =>
  image.url ? 'image' : colour ? 'colour' : picked

/**
 * A section's background (Figma "Editor sidebars · Shopify copy", frame 48): None, Colour or
 * Image on one switch. Colour is the colour box with the theme's own colours under it, which
 * follow the colour scheme; Image is a picture tile with Change and Remove, then the overlay.
 * Leaving a choice takes it off the page but remembers it, so switching back brings it back.
 */
export default function BackgroundField({
  colour,
  image,
  overlay,
  maxOverlay,
  onPatch,
}: BackgroundFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.settingsControls)
  const theme = useThemePreview()
  // The choice just made, until it has a value of its own (Image before a picture is picked).
  const [picked, setPicked] = useState<Mode>('none')
  const [last, setLast] = useState({ colour, image })

  // Event handlers
  const handleMode = (next: Mode) => {
    if (next === modeOf(colour, image, picked)) return
    const kept = { colour: colour || last.colour, image: image.url ? image : last.image }
    setLast(kept)
    setPicked(next)
    onPatch({
      backgroundColor: next === 'colour' ? kept.colour : '',
      backgroundImage: next === 'image' ? kept.image : { url: '', alt: '' },
    })
  }
  const handleColour = (next: string) => onPatch({ backgroundColor: next })

  // Render logic
  const mode = modeOf(colour, image, picked)
  const scheme = theme?.schemes.find((s) => s.id === theme.lightScheme) ?? theme?.schemes[0]
  const swatch: Record<string, string | undefined> = {
    background: scheme?.background,
    ink: scheme?.text,
    brand: scheme?.button,
  }
  const shown = swatch[colour] ?? safeColour(colour) ?? swatch.background ?? '#FFFFFF'
  const modes = [
    { value: 'none' as const, label: copy.noBackground },
    { value: 'colour' as const, label: copy.backgroundColour },
    { value: 'image' as const, label: copy.backgroundImage },
  ]

  return (
    <div className="flex flex-col gap-3">
      <FieldFrame label={copy.background}>
        <SettingsSegmented
          label={copy.background}
          hideLabel
          options={modes}
          value={mode}
          onChange={handleMode}
        />
      </FieldFrame>
      {mode === 'colour' ? (
        <>
          <SwatchRow
            label={copy.backgroundColour}
            value={shown.toUpperCase()}
            onChange={handleColour}
          />
          <div className="flex flex-col gap-1.5">
            <p className="text-xs leading-4 text-muted-foreground">{copy.followsTheme}</p>
            <div
              role="radiogroup"
              aria-label={copy.followsTheme}
              className="flex flex-wrap gap-1.5"
            >
              {TOKENS.map((token) => (
                // biome-ignore lint/a11y/useSemanticElements: a styled chip in a radio group; a native radio input cannot carry this look.
                <button
                  key={token}
                  type="button"
                  role="radio"
                  aria-checked={colour === token}
                  onClick={() => handleColour(token)}
                  className={cn(SWATCH_CHIP, swatchChipState(colour === token))}
                >
                  <span
                    aria-hidden
                    className="size-4 shrink-0 rounded-full ring-1 ring-border ring-inset"
                    style={{ backgroundColor: swatch[token] }}
                  />
                  {copy.backgroundTokens[token]}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
      {mode === 'image' ? (
        <>
          <ImageField
            tile
            value={image}
            onChange={(next) => {
              setPicked('image')
              onPatch({ backgroundImage: next })
            }}
          />
          {overlay !== undefined && image.url ? (
            <SliderField
              label={copy.overlay}
              value={overlay}
              min={0}
              max={maxOverlay}
              step={1}
              unit="%"
              onChange={(next) => onPatch({ overlayOpacity: next })}
            />
          ) : null}
        </>
      ) : null}
    </div>
  )
}

'use client'

import type { Theme } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import SwitchRow from '@/components/fields/switch-row'
import { customizeThemeSettingsContent } from '@/data/customize-theme-settings'
import { useCopy } from '@/hooks/use-copy'
import CardSample from './card-sample'
import CustomizeSelectField from './customize/customize-select-field'
import SketchTiles from './customize/sketch-tiles'
import SliderField from './customize/slider-field'

type CardSettingsProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

type Ratio = Theme['cards']['imageRatio']
type CardSwitch =
  | 'showVendor'
  | 'showRating'
  | 'showSaleBadge'
  | 'hoverImage'
  | 'showQuickAdd'
  | 'showWishlist'

const STYLES = ['standard', 'minimal'] as const

const RATIOS: Ratio[] = ['square', 'portrait', 'natural']

/** Each shape's sketch: the grey block inside its tile. */
const SKETCH: Record<Ratio, string> = {
  square: 'size-7',
  portrait: 'h-7 w-5.5',
  landscape: 'h-5 w-7',
  natural: 'h-5.5 w-8',
}

/**
 * Theme settings › Product cards (Figma "Editor sidebars · Shopify copy", frame 63): a small card
 * that follows every choice, the picture's shape as sketches, what the card shows, then its style
 * and corners.
 */
export default function CardSettings({ theme, onChange }: CardSettingsProps) {
  // Hooks
  const copy = useCopy(customizeThemeSettingsContent.cards)

  // Helpers
  const setCards = (patch: Partial<Theme['cards']>) =>
    onChange({ ...theme, cards: { ...theme.cards, ...patch } })

  // Render logic
  const cards = theme.cards
  // Landscape is no longer offered, but a theme saved with it keeps its tile.
  const ratios = cards.imageRatio === 'landscape' ? [...RATIOS, cards.imageRatio] : RATIOS
  const switches: [CardSwitch, string][] = [
    ['showVendor', copy.brand],
    ['showRating', copy.rating],
    ['showSaleBadge', copy.saleBadge],
    ['hoverImage', copy.hoverImage],
    ['showQuickAdd', copy.quickAdd],
    ['showWishlist', copy.wishlist],
  ]

  return (
    <>
      <CardSample theme={theme} />
      <SketchTiles
        label={copy.shape}
        value={cards.imageRatio}
        options={ratios.map((value) => ({
          value,
          label: copy.shapes[value],
          sketch: <span className={cn('rounded-xs bg-foreground/20', SKETCH[value])} />,
        }))}
        onChange={(imageRatio) => setCards({ imageRatio })}
      />
      {switches.map(([key, label]) => (
        <SwitchRow
          key={key}
          label={label}
          checked={cards[key]}
          onChange={(on) => setCards({ [key]: on })}
          weight="normal"
        />
      ))}
      <CustomizeSelectField
        name="cards-style"
        id="theme-card-style"
        field={{
          label: copy.style,
          options: STYLES.map((value) => ({ value, label: copy.styles[value] })),
        }}
        value={cards.style}
        onChange={(style) => setCards({ style: style as Theme['cards']['style'] })}
      />
      <SliderField
        label={copy.radius}
        value={theme.shape.cardRadius}
        min={0}
        max={40}
        step={1}
        unit="px"
        onChange={(cardRadius) => onChange({ ...theme, shape: { ...theme.shape, cardRadius } })}
      />
    </>
  )
}

'use client'

import type { Theme } from '@commerce/core/theme'
import SwitchRow from '@/components/fields/switch-row'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import ChoiceField from './choice-field'
import RangeField from './range-field'

type CardSettingsProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

const STYLES = ['standard', 'minimal'] as const

const RATIOS = ['square', 'portrait', 'landscape', 'natural'] as const

/** Product card image shape, extras and corner radius. */
export default function CardSettings({ theme, onChange }: CardSettingsProps) {
  // Hooks
  const copy = useCopy(themesContent)

  // Helpers
  const setCards = (patch: Partial<Theme['cards']>) =>
    onChange({ ...theme, cards: { ...theme.cards, ...patch } })

  // Render logic
  const styles = STYLES.map((value) => ({ value, label: copy.cards.styles[value] }))
  const ratios = RATIOS.map((value) => ({ value, label: copy.cards.ratios[value] }))
  const cards = theme.cards

  return (
    <>
      <ChoiceField
        label={copy.cards.style}
        value={cards.style}
        options={styles}
        onChange={(style) => setCards({ style })}
      />
      <ChoiceField
        label={copy.cards.ratio}
        value={cards.imageRatio}
        options={ratios}
        onChange={(imageRatio) => setCards({ imageRatio })}
      />
      <SwitchRow
        label={copy.cards.vendor}
        checked={cards.showVendor}
        onChange={(showVendor) => setCards({ showVendor })}
        weight="normal"
      />
      <SwitchRow
        label={copy.cards.saleBadge}
        checked={cards.showSaleBadge}
        onChange={(showSaleBadge) => setCards({ showSaleBadge })}
        weight="normal"
      />
      <SwitchRow
        label={copy.cards.rating}
        description={copy.cards.ratingHelp}
        checked={cards.showRating}
        onChange={(showRating) => setCards({ showRating })}
        weight="normal"
      />
      <SwitchRow
        label={copy.cards.quickAdd}
        checked={cards.showQuickAdd}
        onChange={(showQuickAdd) => setCards({ showQuickAdd })}
        weight="normal"
      />
      <SwitchRow
        label={copy.cards.wishlist}
        checked={cards.showWishlist}
        onChange={(showWishlist) => setCards({ showWishlist })}
        weight="normal"
      />
      <SwitchRow
        label={copy.cards.emi}
        description={copy.cards.emiHelp}
        // Unset reads as on: our own themes show it until turned off (`cardShowsEmi`).
        checked={cards.showEmi ?? true}
        onChange={(showEmi) => setCards({ showEmi })}
        weight="normal"
      />
      <SwitchRow
        label={copy.cards.hoverImage}
        checked={cards.hoverImage}
        onChange={(hoverImage) => setCards({ hoverImage })}
        weight="normal"
      />
      <RangeField
        label={copy.cards.radius}
        value={theme.shape.cardRadius}
        min={0}
        max={40}
        step={1}
        format={copy.units.px}
        onChange={(cardRadius) => onChange({ ...theme, shape: { ...theme.shape, cardRadius } })}
      />
    </>
  )
}

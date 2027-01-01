'use client'

import { schemeFor, type Theme } from '@commerce/core/theme'
import { HeartIcon, Plus, StarIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { customizeThemeSettingsContent } from '@/data/customize-theme-settings'
import { useCopy } from '@/hooks/use-copy'

type CardSampleProps = { theme: Theme }

const rem = (px: number) => `${px / 16}rem`

const SHAPES: Record<Theme['cards']['imageRatio'], string> = {
  square: 'aspect-square',
  portrait: 'aspect-4/5',
  landscape: 'aspect-4/3',
  // A picture keeps its own shape: drawn wider than tall, as in the Natural tile.
  natural: 'aspect-5/4',
}

/**
 * The small card at the top of Theme settings › Product cards (Figma "Editor sidebars · Shopify
 * copy", frame 63): one made-up product in the theme's light colours, showing each choice under
 * it as it is made. Pointing at it swaps to the second picture when that is on.
 */
export default function CardSample({ theme }: CardSampleProps) {
  // Hooks
  const copy = useCopy(customizeThemeSettingsContent.cards.sample)

  // Render logic
  const { cards, shape, shared } = theme
  const c = schemeFor(theme, 'light')
  const minimal = cards.style === 'minimal'
  const corner = Math.min(shape.cardRadius, 20)

  return (
    <div
      role="img"
      aria-label={copy.label}
      className={cn('group/sample flex w-35 flex-col gap-1.5 bg-card', minimal ? '' : 'border p-2')}
      style={{
        backgroundColor: c.background,
        borderColor: c.line,
        color: c.text,
        borderRadius: rem(corner),
      }}
    >
      <span
        className={cn('relative block w-full overflow-hidden', SHAPES[cards.imageRatio])}
        style={{ borderRadius: rem(minimal ? corner : Math.max(0, corner - 2)) }}
      >
        <span className="absolute inset-0 bg-zinc-400" />
        {cards.hoverImage ? (
          <span className="absolute inset-0 bg-zinc-600 opacity-0 transition-opacity duration-200 group-hover/sample:opacity-100 motion-reduce:transition-none" />
        ) : null}
        {cards.showSaleBadge ? (
          <span
            className="absolute top-1.5 left-1.5 rounded px-1.5 text-micro leading-4 font-medium text-white"
            style={{ backgroundColor: shared.sale }}
          >
            {copy.sale}
          </span>
        ) : null}
        {cards.showWishlist ? (
          <HeartIcon aria-hidden className="absolute top-1.5 right-1.5 size-3.5 text-white" />
        ) : null}
        {cards.showQuickAdd ? (
          <span
            className="absolute right-1.5 bottom-1.5 flex size-5 items-center justify-center rounded-full"
            style={{ backgroundColor: c.background, color: c.text }}
          >
            <Plus aria-hidden className="size-3" />
          </span>
        ) : null}
      </span>
      <span className="flex flex-col gap-0.5 leading-4">
        {cards.showVendor ? (
          <span className="text-micro" style={{ color: c.textMuted }}>
            {copy.brand}
          </span>
        ) : null}
        <span className="truncate text-period font-semibold">{copy.title}</span>
        <span className="flex items-center gap-1 text-micro tabular-nums">
          {cards.showRating ? (
            <>
              <StarIcon aria-hidden className="size-3 fill-current" />
              {copy.rating}
              <span aria-hidden>·</span>
            </>
          ) : null}
          {copy.price}
        </span>
      </span>
    </div>
  )
}

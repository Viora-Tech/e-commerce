import type { IconComponent } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { TILE_CLASS, type TileTone } from '@/components/status/tile-tone'

type IconBadgeProps = {
  icon: IconComponent
  /**
   * The tile's tint, by what it shows: pick it from `TILE` (`@/components/status/tile-tone`),
   * e.g. `TILE.money` for revenue, `TILE.carts` for carts. Neutral (grey) by default.
   */
  tone?: TileTone
  /** `md` is 2.5rem (page headers, help rows, empty states), `sm` is 2rem (cards and rows). */
  size?: 'sm' | 'md'
  className?: string
}

const SIZE = { sm: 'size-8 [&_svg]:size-4', md: 'size-10 [&_svg]:size-5' } as const

/** Icon in a soft-tinted rounded square (0.75rem corners): one colour per meaning. */
export default function IconBadge({
  icon: Icon,
  tone = 'neutral',
  size = 'md',
  className,
}: IconBadgeProps) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center rounded-xl',
        TILE_CLASS[tone],
        SIZE[size],
        className,
      )}
      aria-hidden="true"
    >
      <Icon weight="duotone" />
    </span>
  )
}

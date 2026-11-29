import type { IconComponent } from '@commerce/ui/icons'
import type { ReactNode } from 'react'
import IconBadge from '@/components/layout/icon-badge'
import type { TileTone } from '@/components/status/tile-tone'

type TileTitleProps = {
  icon: IconComponent
  /** What the card is about, from `TILE` (tile-tone). */
  tone: TileTone
  children: ReactNode
}

/** A card title with its 2rem icon tile in front, tinted by meaning (Figma 29 Nov colour tiles). */
export default function TileTitle({ icon, tone, children }: TileTitleProps) {
  // Render logic
  return (
    <span className="flex items-center gap-3">
      <IconBadge icon={icon} tone={tone} size="sm" />
      {children}
    </span>
  )
}

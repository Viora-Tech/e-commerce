import { BADGE } from './blocks-commerce-styles'

export type BadgeVariant = 'default' | 'secondary' | 'outline'

type BlocksBadgeProps = {
  text: string
  variant?: BadgeVariant | undefined
}

/** shadcn's Badge on the Blocks tokens: a small rounded label ("New", "Sold out"). */
export default function BlocksBadge({ text, variant = 'default' }: BlocksBadgeProps) {
  // Early returns
  if (!text.trim()) return null

  return (
    <span data-slot="badge" className={`${BADGE.base} ${BADGE[variant] ?? BADGE.default}`}>
      {text}
    </span>
  )
}

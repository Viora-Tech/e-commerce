import { BADGE, STATUS_BADGE } from './blocks-commerce-styles'

export type BadgeVariant = 'default' | 'secondary' | 'outline' | 'pill' | BadgeStatus
/** Status labels: small capitals on a tint of their colour, with a dot. */
type BadgeStatus = keyof typeof STATUS_BADGE.tone

const isStatus = (variant: string): variant is BadgeStatus => variant in STATUS_BADGE.tone

type BlocksBadgeProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  text: string
  variant?: BadgeVariant | undefined
}

/** shadcn's Badge on the Blocks tokens: a small rounded label ("New", "Sold out"). */
export default function BlocksBadge({ blockId, text, variant = 'default' }: BlocksBadgeProps) {
  // Early returns
  if (!text.trim()) return null
  if (isStatus(variant))
    return (
      <span
        data-block-id={blockId}
        data-slot="badge"
        className={`${STATUS_BADGE.base} ${STATUS_BADGE.tone[variant]}`}
      >
        <span aria-hidden="true" className={STATUS_BADGE.dot} />
        {text}
      </span>
    )

  return (
    <span
      data-block-id={blockId}
      data-slot="badge"
      className={`${BADGE.base} ${BADGE[variant] ?? BADGE.default}`}
    >
      {text}
    </span>
  )
}

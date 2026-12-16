import { asSlot } from '../../slot-types'
import { POST_CARD, POST_CARD_RAISED } from './post-styles'

export type KitPostCardProps = {
  id?: string | undefined
  /** Pieces of the post, and any other blocks. */
  content: unknown
  /** On the theme's card surface, with the post's title as typed. */
  raised?: boolean | undefined
}

/** The card every post of a Posts block wears. */
export default function KitPostCard({ id, content, raised }: KitPostCardProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <div data-block-id={id} data-slot="post-card" className="flex w-full">
      <Content
        className={raised ? `${POST_CARD} ${POST_CARD_RAISED}` : POST_CARD}
        minEmptyHeight={160}
      />
    </div>
  )
}

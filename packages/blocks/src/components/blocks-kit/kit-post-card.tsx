import { asSlot } from '../../slot-types'
import { POST_CARD } from './post-styles'

export type KitPostCardProps = {
  id?: string | undefined
  /** Pieces of the post, and any other blocks. */
  content: unknown
}

/** The card every post of a Posts block wears. */
export default function KitPostCard({ id, content }: KitPostCardProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <div data-block-id={id} data-slot="post-card" className="flex w-full">
      <Content className={POST_CARD} minEmptyHeight={160} />
    </div>
  )
}

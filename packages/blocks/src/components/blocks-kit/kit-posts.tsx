import { KitPostProvider } from '@commerce/blocks/parts'
import type { CSSProperties } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { asSlot } from '../../slot-types'
import type { ShownPost } from './post-scope'
import { POSTS } from './post-styles'

export type KitPostsProps = {
  id?: string | undefined
  /** One Post card, drawn again for every post. */
  content: unknown
  limit: number
  columns: number
  gap: number
  /** The posts found when the page resolves. */
  resolved?: ShownPost[] | null | undefined
  editing?: boolean | undefined
}

const within = (value: number, least: number, most: number) =>
  Math.max(least, Math.min(most, Math.round(Number(value)) || least))

/**
 * Blog posts as cards: columns on a computer, a row to swipe on a phone. Every post wears the same
 * card. Draws nothing while there are no posts; the editor shows stand-ins and says so.
 */
export default function KitPosts({
  id,
  content,
  limit,
  columns,
  gap,
  resolved,
  editing = false,
}: KitPostsProps) {
  // Render logic
  const Card = asSlot(content)
  const found = resolved ?? []
  const samples = Array.from({ length: within(limit, 1, 4) }, (_, i) => ({
    ...copy.posts.sample,
    href: `#${i}`,
    number: '',
  }))
  const posts = found.length > 0 ? found : editing ? samples : []
  const style = { '--post-gap': `${within(gap, 0, 96) / 16}rem` } as CSSProperties

  // Early returns
  if (posts.length === 0) return null

  return (
    <div data-block-id={id} data-slot="posts" className="w-full">
      <ol className={`${POSTS.shelf} ${POSTS.columns[within(columns, 2, 4)]}`} style={style}>
        {posts.map((post) => (
          <li key={post.href} className={POSTS.cell}>
            <KitPostProvider post={post}>
              <Card className="contents" minEmptyHeight={160} />
            </KitPostProvider>
          </li>
        ))}
      </ol>
      {found.length === 0 ? (
        <p className="mt-3! text-sm text-(--muted-foreground)">{copy.posts.hint}</p>
      ) : null}
    </div>
  )
}

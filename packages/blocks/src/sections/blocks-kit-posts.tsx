import { KitPostText } from '@commerce/blocks/parts'
import type { ComponentConfig } from '@puckeditor/core'
import type { ArticleLoader } from '../blog-posts-block'
import KitPostCard, { type KitPostCardProps } from '../components/blocks-kit/kit-post-card'
import type { KitPostTextProps } from '../components/blocks-kit/kit-post-text'
import KitPosts, { type KitPostsProps } from '../components/blocks-kit/kit-posts'
import type { ShownPost } from '../components/blocks-kit/post-scope'
import { blocksKitContent as copy } from '../data/blocks-kit'
import type { CardArticle } from '../types'
import { C, kf, kitBlock, L, num, segments, text, yesNo } from './blocks-kit-fields'
import { BLOCKS_IN_GROUPS } from './blocks-theme-fields'

/** As many posts as the store hands out at once. */
const MOST = 12

const piece = (shows: KitPostTextProps['shows'], words = '') => ({
  type: 'KitPostText',
  props: { shows, letters: 0, words },
})

/** The posts in the order asked for, each with its number in the series (from a tag like `notes-03`). */
export function orderedPosts(
  posts: CardArticle[],
  { order, numberTag, limit }: { order: unknown; numberTag: string; limit: number },
): ShownPost[] {
  const numberOf = (post: CardArticle) =>
    (numberTag && post.tags?.find((t) => t.startsWith(numberTag))?.slice(numberTag.length)) || ''
  const numbered = posts.map(({ href, title, excerpt, blogTitle, dateLabel, ...rest }) => ({
    ...{ href, title, excerpt, blogTitle, dateLabel },
    number: numberOf({ href, title, excerpt, blogTitle, dateLabel, ...rest }),
  }))
  if (order === 'number')
    // Posts with no number come last.
    numbered.sort(
      (a, b) =>
        Number(!a.number) - Number(!b.number) ||
        a.number.localeCompare(b.number, 'en', { numeric: true }),
    )
  return numbered.slice(0, limit)
}

/** Posts (a blog's, as cards in columns), the card they wear, and the pieces of a post in it. */
export function blocksKitPosts(loadArticles: ArticleLoader | undefined) {
  return {
    KitPosts: kitBlock(
      'KitPosts',
      {
        content: C({ type: 'slot', label: kf.content, allow: ['KitPostCard'] }),
        blog: C(text(kf.postsBlog)),
        tag: C(text(kf.postsTag)),
        order: C(
          segments(kf.postsOrder, [
            ['newest', kf.postsNewest],
            ['number', kf.postsNumber],
          ]),
        ),
        numberTag: C({
          ...text(kf.postsNumberTag),
          visibleIf: { field: 'order', is: 'number' },
        }),
        limit: C(num(kf.postsLimit, 1, MOST)),
        columns: L(num(kf.columns, 2, 4)),
        gap: L(num(kf.gap, 0, 96)),
      },
      {
        content: [
          {
            type: 'KitPostCard',
            props: {
              content: [piece('label'), piece('title'), piece('excerpt'), piece('more', copy.read)],
            },
          },
        ],
        blog: '',
        tag: '',
        order: 'newest',
        numberTag: '',
        limit: 4,
        columns: 4,
        gap: 16,
      },
      (p) => <KitPosts {...(p as unknown as KitPostsProps)} />,
      {
        resolveData: async ({ props }) => {
          const word = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
          const limit = Math.max(1, Math.min(MOST, Math.round(Number(props.limit)) || 4))
          const tag = word(props.tag)
          const posts =
            (await loadArticles?.({
              ...(word(props.blog) ? { blogHandle: word(props.blog) } : {}),
              ...(tag ? { tag } : {}),
              // A series is put in order first, so all of it is needed.
              limit: props.order === 'number' ? MOST : limit,
            }).catch(() => [])) ?? []
          const resolved = orderedPosts(posts, {
            order: props.order,
            numberTag: word(props.numberTag),
            limit,
          })
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),
    KitPostCard: kitBlock(
      'KitPostCard',
      {
        content: C({
          type: 'slot',
          label: kf.content,
          allow: ['KitPostText', ...BLOCKS_IN_GROUPS],
        }),
        raised: L(yesNo(kf.raised)),
      },
      { content: [] },
      (p) => <KitPostCard {...(p as unknown as KitPostCardProps)} />,
    ),
    KitPostText: kitBlock(
      'KitPostText',
      {
        shows: C(
          segments(kf.postShows, [
            ['label', kf.postLabel],
            ['title', kf.title],
            ['excerpt', kf.postExcerpt],
            ['date', kf.postDate],
            ['more', kf.postMore],
          ]),
        ),
        words: C(text(kf.postWords)),
        letters: C({
          ...num(kf.postLetters, 0, 400),
          visibleIf: { field: 'shows', is: 'excerpt' },
        }),
      },
      { shows: 'title', words: '', letters: 0 },
      (p) => <KitPostText {...(p as unknown as KitPostTextProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}

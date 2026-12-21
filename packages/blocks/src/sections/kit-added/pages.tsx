import { KitPhotos } from '@commerce/blocks/parts'
import type { ComponentConfig } from '@puckeditor/core'
import KitArticleBack from '../../components/blocks-kit/content-page/kit-article-back'
import KitArticleNeighbours from '../../components/blocks-kit/content-page/kit-article-neighbours'
import KitArticleTags from '../../components/blocks-kit/content-page/kit-article-tags'
import KitBlogPosts from '../../components/blocks-kit/content-page/kit-blog-posts'
import KitBlogTags from '../../components/blocks-kit/content-page/kit-blog-tags'
import KitPageText from '../../components/blocks-kit/content-page/kit-page-text'
import KitPageTitle from '../../components/blocks-kit/content-page/kit-page-title'
import KitPhotoWord from '../../components/blocks-kit/content-page/kit-photo-word'
import type { KitPhoto } from '../../components/blocks-kit/content-page/kit-photos'
import KitSeries from '../../components/blocks-kit/content-page/kit-series'
import KitTimeline, {
  type TimelineEntry,
  type TimelineStatus,
} from '../../components/blocks-kit/content-page/kit-timeline'
import type { ShownPost } from '../../components/blocks-kit/post-scope'
import BlocksCardHint from '../../components/blocks-theme/blocks-card-hint'
import {
  kitPagesContent as copy,
  type kitPagesChildren,
  type kitPagesTypes,
} from '../../data/kit-added/pages'
import { richtextNode } from '../../richtext-node'
import { safeHref } from '../../slot-types'
import type { CardProduct } from '../../types'
import type { BlocksKitOptions } from '../blocks-kit'
import { C, image, kitBlock, L, num, segments, text } from '../blocks-kit-fields'
import { orderedPosts } from '../blocks-kit-posts'
import type { SectionMetadata } from '../dynamic'

type Added = (typeof kitPagesTypes)[number] | (typeof kitPagesChildren)[number]

const f = copy.fields
const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const rowsOf = (value: unknown) =>
  Array.isArray(value) ? (value as Record<string, unknown>[]) : []
/** A line in the editor where the block has nothing to draw; nothing on the shop. */
const hint = (editing: boolean, words: string) => (editing ? <BlocksCardHint text={words} /> : null)

/** As many posts as the store hands out at once, and squares the number 404 fills. */
const MOST_POSTS = 12
const MOST_PRODUCTS = 46

const STATUSES: TimelineStatus[] = ['done', 'now', 'planned']
const statusOf = (value: unknown): TimelineStatus => STATUSES.find((s) => s === value) ?? 'planned'

const entryOf = (row: Record<string, unknown>): TimelineEntry => ({
  when: str(row.when),
  title: str(row.title),
  text: richtextNode(row.text),
  status: statusOf(row.status),
  picture: row.picture as TimelineEntry['picture'],
  link: safeHref(row.link),
  linkLabel: str(row.linkLabel),
})

const photosOf = (value: unknown): KitPhoto[] =>
  rowsOf(value).flatMap((row) => {
    const photo = row.photo as Partial<KitPhoto> | undefined
    return photo?.url ? [{ ...photo, url: photo.url, alt: str(photo.alt) }] : []
  })

const blogOf = (meta: SectionMetadata | undefined) => meta?.blogView
const postOf = (meta: SectionMetadata | undefined) => meta?.articleView

/** Content page blocks of the Blocks kit (names and words in `data/kit-added/pages.ts`). */
export function kitAddedPages(options: BlocksKitOptions): Record<Added, ComponentConfig> {
  return {
    KitPageTitle: kitBlock(
      'KitPageTitle',
      {
        alignment: L(
          segments(f.alignment, [
            ['left', f.left],
            ['center', f.center],
          ]),
        ),
      },
      { alignment: 'left' },
      ({ editing, alignment }, meta) => (
        <KitPageTitle
          title={meta?.pageView?.title ?? blogOf(meta)?.title ?? ''}
          center={alignment === 'center'}
          editing={editing}
        />
      ),
    ),

    KitPageText: kitBlock('KitPageText', {}, {}, ({ editing }, meta) => (
      <KitPageText page={meta?.pageView} blog={blogOf(meta)} editing={editing} />
    )),

    KitBlogTags: kitBlock('KitBlogTags', {}, {}, ({ editing }, meta) => {
      const blog = blogOf(meta)
      return blog ? <KitBlogTags blog={blog} /> : hint(editing, copy.hints.blog)
    }),

    KitBlogPosts: kitBlock('KitBlogPosts', {}, {}, ({ editing }, meta) => {
      const blog = blogOf(meta)
      return blog ? <KitBlogPosts blog={blog} /> : hint(editing, copy.hints.blog)
    }),

    KitArticleBack: kitBlock('KitArticleBack', {}, {}, ({ editing }, meta) => {
      const post = postOf(meta)
      return post ? <KitArticleBack post={post} /> : hint(editing, copy.hints.post)
    }),

    KitArticleTags: kitBlock('KitArticleTags', {}, {}, ({ editing }, meta) => {
      const post = postOf(meta)
      return post ? <KitArticleTags post={post} /> : hint(editing, copy.hints.post)
    }),

    KitArticleNeighbours: kitBlock('KitArticleNeighbours', {}, {}, ({ editing }, meta) => {
      const post = postOf(meta)
      return post ? <KitArticleNeighbours post={post} /> : hint(editing, copy.hints.post)
    }),

    KitSeries: kitBlock(
      'KitSeries',
      {
        tag: C(text(f.seriesTag)),
        numberTag: C(text(f.numberTag)),
        letters: C(num(f.letters, 0, 400)),
      },
      { tag: '', numberTag: '', letters: 90 },
      (p, meta) => {
        const posts = (p.resolved as ShownPost[] | null | undefined) ?? []
        // One post alone is no series.
        return posts.length > 1 ? (
          <KitSeries
            posts={posts}
            current={postOf(meta)?.path}
            letters={Math.max(0, Number(p.letters) || 0)}
          />
        ) : (
          hint(p.editing, copy.hints.series)
        )
      },
      {
        resolveData: async ({ props }, { metadata }) => {
          const open = postOf(metadata as SectionMetadata | undefined)
          const tag = str(props.tag)
          const posts = tag
            ? ((await options
                .loadArticles?.({
                  ...(open ? { blogHandle: open.blogHandle } : {}),
                  tag,
                  limit: MOST_POSTS,
                })
                .catch(() => [])) ?? [])
            : []
          const resolved = orderedPosts(posts, {
            order: 'number',
            numberTag: str(props.numberTag),
            limit: MOST_POSTS,
          })
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),

    KitPhotos: kitBlock(
      'KitPhotos',
      {
        photos: C({
          type: 'array',
          label: f.photos,
          max: 12,
          getItemSummary: (row: Record<string, unknown>) =>
            str((row.photo as { alt?: unknown } | undefined)?.alt) || f.photo,
          defaultItemProps: { photo: { url: '', alt: '' } },
          arrayFields: { photo: image(f.photo) },
        }),
        layout: L(
          segments(f.layout, [
            ['feature', f.feature],
            ['even', f.even],
          ]),
        ),
      },
      { photos: [], layout: 'feature' },
      (p) => {
        const photos = photosOf(p.photos)
        return photos.length > 0 ? (
          <KitPhotos
            id={p.id as string}
            photos={photos}
            layout={p.layout === 'even' ? 'even' : 'feature'}
          />
        ) : (
          hint(p.editing, copy.hints.photos)
        )
      },
    ),

    KitPhotoWord: kitBlock(
      'KitPhotoWord',
      { word: C(text(f.word)), collection: C(text(f.collection)) },
      { word: '404', collection: '' },
      (p) => (
        <KitPhotoWord
          word={str(p.word) || '404'}
          products={(p.resolved as CardProduct[] | null | undefined) ?? []}
        />
      ),
      {
        resolveData: async ({ props }) => {
          const collectionHandle = str(props.collection)
          const resolved =
            (await options
              .loadProducts?.({
                ...(collectionHandle ? { collectionHandle } : {}),
                limit: MOST_PRODUCTS,
              })
              .catch(() => [])) ?? []
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),

    KitTimeline: kitBlock(
      'KitTimeline',
      {
        entries: C({
          type: 'array',
          label: f.entries,
          max: 30,
          getItemSummary: (row: Record<string, unknown>) =>
            [str(row.when), str(row.title)].filter(Boolean).join(', ') || f.title,
          defaultItemProps: { ...copy.defaults.entry },
          arrayFields: {
            when: text(f.when),
            title: text(f.title),
            text: { type: 'richtext', label: f.text },
            status: segments(f.status, [
              ['done', copy.ui.status.done],
              ['now', copy.ui.status.now],
              ['planned', copy.ui.status.planned],
            ]),
            picture: image(f.picture),
            link: text(f.link),
            linkLabel: text(f.linkLabel),
          },
        }),
        note: C(text(f.note)),
        layout: L(
          segments(f.layout, [
            ['cards', f.cards],
            ['line', f.line],
          ]),
        ),
      },
      { entries: copy.defaults.entries.map((e) => ({ ...e })), note: '', layout: 'line' },
      (p) => (
        <KitTimeline
          entries={rowsOf(p.entries).map(entryOf)}
          layout={p.layout === 'cards' ? 'cards' : 'line'}
          note={str(p.note)}
        />
      ),
    ),
  }
}

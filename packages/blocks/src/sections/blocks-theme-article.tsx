import type { ComponentConfig } from '@puckeditor/core'
import type { ArticleLoader } from '../blog-posts-block'
import BlocksArticleBody from '../components/blocks-theme/blocks-article-body'
import BlocksArticleImage from '../components/blocks-theme/blocks-article-image'
import BlocksArticleMeta from '../components/blocks-theme/blocks-article-meta'
import BlocksArticleShare from '../components/blocks-theme/blocks-article-share'
import { ARTICLE, POST } from '../components/blocks-theme/blocks-article-styles'
import BlocksArticleTitle from '../components/blocks-theme/blocks-article-title'
import BlocksPostGrid from '../components/blocks-theme/blocks-post-grid'
import BlocksSectionFrame, {
  type BlocksSectionFrameProps,
} from '../components/blocks-theme/blocks-section-frame'
import { blocksArticleContent as ac } from '../data/blocks-theme-article'
import type { CardArticle } from '../types'
import { BLOCKS_ARTICLE_BLOCKS, type BlocksArticleType } from './blocks-article-types'
import {
  BLOCKS_IN_GROUPS,
  type BlocksThemeSection,
  block,
  C,
  designId,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  type PuckProp,
  SECTION_GROUP_DEFAULTS,
  sectionGroupShape,
  segments,
  yesNo,
} from './blocks-theme-fields'
import { type Configs, nodeOf } from './blocks-theme-page'
import type { SectionMetadata } from './dynamic'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme blog post page, More posts
 * WHAT:  The Blocks theme's blog post page (Figma "Editor sidebars · Shopify copy", frame 84): the
 *        "Blog post" section holds Title, Date and author, Featured image, Content and Share
 *        buttons, all reading the open post (`metadata.articleView`), and "More posts" lists the
 *        same blog's other posts in a grid.
 * WHERE: `../puck-config.tsx` registers them beside the theme's own sections; only a Blog post
 *        section takes the post blocks.
 */

/**
 * A block config of this page: it keeps the colours panel of `like`, a block that already has the
 * same ones, under its own name.
 */
export const articleBlock = (
  type: BlocksArticleType,
  like: BlocksThemeSection,
  ...rest: Parameters<typeof block> extends [unknown, ...infer R] ? R : never
): ComponentConfig => ({ ...block(like, ...rest), label: ac.labels[type] })

const viewOf = (puck: PuckProp | undefined) =>
  (puck?.metadata as SectionMetadata | undefined)?.articleView

const size = (value: unknown) => value as 'small' | 'medium' | 'large'

const MOST_POSTS = 12
const limitOf = (value: unknown) =>
  Math.max(1, Math.min(MOST_POSTS, Math.round(Number(value)) || 3))

function articleLeaves(loadArticles: ArticleLoader | undefined): Configs {
  return {
    BlocksArticleTitle: articleBlock(
      'BlocksArticleTitle',
      'BlocksCartTitle',
      {
        fields: {
          size: L(
            segments(ac.fields.size, [
              ['small', ac.fields.small],
              ['medium', ac.fields.medium],
              ['large', ac.fields.large],
            ]),
          ),
          // Added later with no default: a title saved before it keeps its size.
          look: L(
            segments(ac.fields.look, [
              ['plain', ac.fields.plain],
              ['tight', ac.fields.tight],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { size: 'large', ...leafDefaults(false) },
      ({ puck, id, size: s, look }) => (
        <BlocksArticleTitle
          view={viewOf(puck)}
          blockId={designId(puck, id)}
          size={size(s)}
          look={look === 'tight' ? 'tight' : undefined}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksArticleMeta: articleBlock(
      'BlocksArticleMeta',
      'BlocksCartTitle',
      {
        fields: {
          showDate: C(yesNo(ac.fields.showDate)),
          showAuthor: C(yesNo(ac.fields.showAuthor)),
          showReadingTime: C(yesNo(ac.fields.showReadingTime)),
          look: L(
            segments(ac.fields.look, [
              ['plain', ac.fields.plain],
              ['tag', ac.fields.tagChip],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { showDate: true, showAuthor: true, showReadingTime: false, ...leafDefaults(false) },
      ({ puck, showDate, showAuthor, showReadingTime, look }) => (
        <BlocksArticleMeta
          view={viewOf(puck)}
          showDate={showDate !== false}
          showAuthor={showAuthor !== false}
          showReadingTime={showReadingTime === true}
          look={look === 'tag' ? 'tag' : undefined}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksArticleImage: articleBlock(
      'BlocksArticleImage',
      'BlocksCartTitle',
      {
        fields: {
          ratio: L(
            segments(ac.fields.ratio, [
              ['wide', ac.fields.wide],
              ['square', ac.fields.square],
              ['natural', ac.fields.natural],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { ratio: 'wide', ...leafDefaults(false), width: 'fill' },
      ({ puck, ratio }) => (
        <BlocksArticleImage view={viewOf(puck)} ratio={String(ratio)} editing={isEditing(puck)} />
      ),
    ),
    BlocksArticleBody: articleBlock(
      'BlocksArticleBody',
      'BlocksProductDescription',
      { fields: { ...leafLayout(false) } },
      { ...leafDefaults(false), width: 'fill' },
      ({ puck }) => <BlocksArticleBody view={viewOf(puck)} editing={isEditing(puck)} />,
    ),
    BlocksArticleShare: articleBlock(
      'BlocksArticleShare',
      'BlocksProductShare',
      {
        fields: {
          shareLabel: C({ type: 'text', label: ac.fields.shareLabel }),
          look: L(
            segments(ac.fields.look, [
              ['icons', ac.fields.icons],
              ['pills', ac.fields.pills],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { shareLabel: ac.defaults.share, ...leafDefaults(false) },
      ({ puck, shareLabel, look }) => (
        <BlocksArticleShare
          view={viewOf(puck)}
          label={typeof shareLabel === 'string' ? shareLabel : ''}
          look={look === 'pills' ? 'pills' : undefined}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksPostGrid: articleBlock(
      'BlocksPostGrid',
      'BlocksResultsGrid',
      {
        fields: {
          limit: C({ type: 'number', label: ac.fields.limit, min: 1, max: MOST_POSTS }),
          showPictures: C(yesNo(ac.fields.showPictures)),
          showDates: C(yesNo(ac.fields.showDates)),
          columns: L({ type: 'number', label: ac.fields.columns, min: 2, max: 4 }),
          phoneColumns: L({ type: 'number', label: ac.fields.phoneColumns, min: 1, max: 2 }),
          ...leafLayout(false),
        },
      },
      {
        limit: 3,
        showPictures: true,
        showDates: true,
        columns: 3,
        phoneColumns: 1,
        ...leafDefaults(false),
        width: 'fill',
      },
      ({ puck, resolved, columns, phoneColumns, showPictures, showDates }) => (
        <BlocksPostGrid
          posts={(resolved as CardArticle[] | undefined) ?? []}
          columns={Number(columns)}
          phoneColumns={Number(phoneColumns)}
          showPictures={showPictures !== false}
          showDates={showDates !== false}
          editing={isEditing(puck)}
        />
      ),
      {
        // The open post's own blog without the post itself; every blog's newest anywhere else.
        resolveData: async ({ props }, { metadata }) => {
          const open = (metadata as SectionMetadata | undefined)?.articleView
          const limit = limitOf(props.limit)
          const posts =
            (await loadArticles?.({
              ...(open ? { blogHandle: open.blogHandle } : {}),
              limit: limit + 1,
            }).catch(() => [])) ?? []
          return {
            props: {
              ...props,
              resolved: posts.filter((p) => p.href !== open?.path).slice(0, limit),
            },
            readOnly: { resolved: true },
          }
        },
      },
    ),
  }
}

/** The blog post page's blocks and its two sections (over the theme's blocks in `leaves`). */
export function blocksArticleSections(
  leaves: Configs,
  loadArticles: ArticleLoader | undefined,
): Configs {
  const own = articleLeaves(loadArticles)
  const node = nodeOf({ ...leaves, ...own }) as (
    type: string,
    props?: Record<string, unknown>,
  ) => ReturnType<ReturnType<typeof nodeOf>>
  const article = sectionGroupShape({ animation: false })
  const more = sectionGroupShape()
  return {
    ...own,
    BlocksMainArticle: articleBlock(
      'BlocksMainArticle',
      'BlocksMainSearch',
      {
        ...article,
        fields: {
          ...article.fields,
          content: {
            ...article.fields.content,
            allow: [...BLOCKS_ARTICLE_BLOCKS, ...BLOCKS_IN_GROUPS],
          },
          measure: L(
            segments(ac.fields.measure, [
              ['normal', ac.fields.normalWidth],
              ['wider', ac.fields.wider],
            ]),
          ),
        },
        padding: false,
      },
      {
        ...SECTION_GROUP_DEFAULTS,
        gap: 24,
        paddingTop: 40,
        paddingBottom: 64,
        content: [
          node('BlocksArticleTitle'),
          node('BlocksArticleMeta'),
          node('BlocksArticleImage'),
          node('BlocksArticleBody'),
          node('BlocksArticleShare'),
        ],
      },
      ({ puck, measure, ...p }) => {
        const view = viewOf(puck)
        if (!view && !isEditing(puck)) return null
        return (
          <>
            {view?.schema}
            <BlocksSectionFrame
              {...(p as unknown as BlocksSectionFrameProps)}
              as="section"
              slot="blocks-main-article"
              className={measure === 'wider' ? ARTICLE.wider : ARTICLE.column}
            />
          </>
        )
      },
      {},
      true,
    ),
    BlocksMorePosts: articleBlock(
      'BlocksMorePosts',
      'BlocksRelatedProducts',
      {
        ...more,
        fields: {
          ...more.fields,
          content: { ...more.fields.content, allow: ['BlocksPostGrid', ...BLOCKS_IN_GROUPS] },
        },
        padding: false,
      },
      {
        ...SECTION_GROUP_DEFAULTS,
        gap: 32,
        paddingTop: 48,
        paddingBottom: 64,
        content: [
          node('BlocksHeading', { text: ac.defaults.morePosts, size: 'h2' }),
          node('BlocksPostGrid'),
        ],
      },
      ({ puck, ...p }) => (
        <BlocksSectionFrame
          {...(p as unknown as BlocksSectionFrameProps)}
          as="section"
          slot="blocks-more-posts"
          className={isEditing(puck) ? undefined : POST.section}
        />
      ),
      {},
      true,
    ),
  }
}

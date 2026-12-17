/**
 * The plain page, the questions page, the reviews page's list, the blog, the article with its
 * series, and the 404.
 *
 * Sizes from `snippets/revamp-pages.liquid`: the questions in a 56rem column, a page's text in
 * 45rem, an article in 52rem, the series in 55rem.
 */
import { band, banner, path, rich, text } from './content'
import { button, type Ctx, kicker, type LiquidProps, type Node, para, title } from './kit'

/**
 * Everything in the middle, as wide as `maxWidth` allows. A group only fills the space along its
 * row, so the column sits in a centred row of its own.
 */
const column = ({ n }: Ctx, name: string, maxWidth: number, gap: number, children: Node[]) =>
  n(
    'BlocksGroup',
    {
      _name: name,
      direction: 'row',
      justify: 'center',
      stackOnPhone: false,
      gap: 0,
      mobileWidth: 'fill',
    },
    [
      n(
        'BlocksGroup',
        { _name: 'Column', width: 'fill', mobileWidth: 'fill', maxWidth, gap },
        children,
      ),
    ],
  )

export function mainPage(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return band(ctx, p, { gap: 12 }, [
    n('KitProductTrail'),
    column(ctx, 'Page', 720, 32, [n('KitPageTitle', { alignment: 'center' }), n('KitPageText')]),
  ])
}

/** A note left in the live text for whoever edits it; shoppers should not read it. */
const EDITOR_NOTE = /\s*These are examples\s*[—-][^<]*/

export function collapsibleContent(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const words = rich(p.subheading).replace(EDITOR_NOTE, '')
  return band(
    ctx,
    p,
    {
      top: { mobile: 64, tablet: 64, desktop: 80 },
      bottom: { mobile: 64, tablet: 64, desktop: 80 },
    },
    [
      column(ctx, 'Questions', 896, 24, [
        banner(ctx, { heading: text(p.heading), words, gap: 8 }),
        n(
          'KitAccordion',
          { look: 'numbered', openFirst: p.open_first === true, multiOpen: true },
          (p.blocks ?? []).map(({ settings: s }, i) =>
            n(
              'KitAccordionItem',
              { title: text(s.question), open: i === 0 && p.open_first === true },
              [n('BlocksText', { body: rich(s.answer), look: 'page' })],
            ),
          ),
        ),
      ]),
    ],
  )
}

/** Live, Judge.me's grid; here every review the Reviews app has, as cards. */
export function reviews(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return band(ctx, p, { top: 80, bottom: 80, gap: 40, needsReviews: true }, [
    n('BlocksGroup', { _name: 'Heading', gap: 4, mobileWidth: 'fill' }, [
      ...(text(p.kicker) ? [kicker(ctx, text(p.kicker))] : []),
      title(ctx, text(p.heading)),
    ]),
    n('KitReviewCards', {
      limit: 24,
      minRating: 1,
      layout: 'grid',
      columns: 3,
      showProduct: true,
      showPhoto: true,
    }),
  ])
}

export function mainBlog(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return band(ctx, p, { top: 24, bottom: 64, gap: 32 }, [
    n('KitProductTrail'),
    n('BlocksGroup', { _name: 'Blog', gap: 56, mobileWidth: 'fill' }, [
      n('BlocksGroup', { _name: 'Banner', surface: 'banner', gap: 16, mobileWidth: 'fill' }, [
        n('KitPageTitle'),
        n('KitPageText'),
        n('KitBlogTags'),
      ]),
      n('KitBlogPosts'),
    ]),
  ])
}

export function mainArticle(_p: LiquidProps, { n }: Ctx): Node {
  return n(
    'BlocksMainArticle',
    {
      measure: 'wider',
      direction: 'column',
      align: 'stretch',
      gap: 32,
      paddingTop: 24,
      paddingBottom: 64,
    },
    [
      n('KitArticleBack'),
      n(
        'BlocksGroup',
        {
          _name: 'Heading',
          gap: 12,
          mobileWidth: 'fill',
          padding: { top: 0, bottom: 24, left: 0, right: 0 },
        },
        [
          n('BlocksArticleMeta', {
            look: 'tag',
            showDate: true,
            showAuthor: false,
            showReadingTime: true,
          }),
          n('BlocksArticleTitle', { look: 'tight' }),
          n('BlocksArticleMeta', { showDate: false, showAuthor: true, showReadingTime: false }),
        ],
      ),
      n('BlocksArticleImage', { ratio: 'natural', width: 'fit' }),
      n('BlocksArticleBody'),
      n('KitArticleTags'),
      n('BlocksGroup', { _name: 'Share', gap: 24, mobileWidth: 'fill' }, [
        n('BlocksDivider'),
        n('BlocksArticleShare', { look: 'pills', shareLabel: 'Share' }),
      ]),
      n('KitArticleNeighbours'),
    ],
  )
}

export function articleSeries(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return band(ctx, p, { top: 0, bottom: 96 }, [
    column(ctx, 'Series', 880, 16, [
      ...(text(p.heading)
        ? [n('BlocksHeading', { text: text(p.heading), size: 'h2', look: 'cardName' })]
        : []),
      n('KitSeries', {
        tag: text(p.series_tag) || 'series-mouse',
        numberTag: 'notes-',
        letters: 90,
      }),
    ]),
  ])
}

export function main404(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return band(ctx, p, { top: 120, bottom: 120, gap: 24 }, [
    n('KitPhotoWord', { word: '404', collection: '' }),
    n('BlocksText', {
      body: para(text(p.message) || 'The page you were looking for does not exist.'),
      look: 'story',
      alignment: 'center',
    }),
    column(ctx, 'Button', 224, 0, [
      button(ctx, 'raised', {
        label: text(p.button_label) || 'Continue shopping',
        href: text(p.button_link) || '/',
        full: true,
      }),
    ]),
    n(
      'BlocksGroup',
      {
        _name: 'Quick links',
        direction: 'row',
        justify: 'center',
        stackOnPhone: false,
        wrap: true,
        gap: 8,
        padding: { top: 8, bottom: 0, left: 0, right: 0 },
      },
      (p.blocks ?? []).map(({ settings: s }) =>
        n(
          'BlocksGroup',
          {
            _name: text(s.label),
            surface: 'card',
            radius: 12,
            hover: 'lift',
            link: path(s.link),
            padding: { top: 11, bottom: 11, left: 16, right: 16 },
          },
          [n('BlocksText', { body: para(text(s.label)), look: 'compact', tone: 'full' })],
        ),
      ),
    ),
  ])
}

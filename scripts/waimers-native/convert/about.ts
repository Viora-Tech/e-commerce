/**
 * The About page: the story over a full picture, the numbers under it, a review wall, the founder's
 * picture and words, the desk photos and the company's timeline.
 *
 * Sizes from `snippets/revamp-about.liquid`. Live, the numbers are meant to overlap the picture;
 * they sit 32 px under it, so they do here too.
 */
import { band, rich, text } from './content'
import { button, type Ctx, kicker, type LiquidProps, type Node, px, space, title } from './kit'

type Picture = { url?: string; alt?: string; width?: number } | undefined

/** "image-with-text": over the whole window without its media panel, else beside its words. */
export function imageWithText(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const picture = p.image as Picture
  const heading = text(p.heading)
  const label = text(p.button_label)
  const href = text(p.button_link)
  const link = (variant: 'raised' | 'quiet') =>
    label && href ? [button(ctx, variant, { label, href, phoneFull: false })] : []
  if (!picture?.url) throw new Error('convert: this section needs its picture')

  if (p.media_panel !== true)
    return band(
      ctx,
      p,
      {
        stage: true,
        backdrop: { url: picture.url, alt: '' },
        behindHeader: false,
        top: 0,
        bottom: 0,
      },
      [
        n(
          'BlocksGroup',
          {
            _name: 'Story',
            gap: 16,
            align: 'start',
            mobileWidth: 'fill',
            maxWidth: 748,
            padding: { top: 64, bottom: 104, left: 44, right: 0 },
            phonePadding: 64,
            phoneSidePadding: 0,
          },
          [
            title(ctx, heading, { size: 'h1', look: 'tightStage' }),
            n('BlocksText', { body: rich(p.body), look: 'story' }),
            ...link('raised'),
          ],
        ),
      ],
    )

  const edge = space(p.padding_top, 64) + 80
  const around = { mobile: edge - 16, tablet: edge - 16, desktop: edge }
  return band(ctx, p, { top: around, bottom: around }, [
    n('KitColumns', { columns: 2, ratio: 'picture', gap: 24 }, [
      n('BlocksGroup', { _name: 'Picture', width: 'fill', mobileWidth: 'fill', height: 'fill' }, [
        n('BlocksImage', { image: picture, ratio: 'panel' }),
      ]),
      n(
        'BlocksGroup',
        {
          _name: 'Words',
          width: 'fill',
          mobileWidth: 'fill',
          height: 'fill',
          justify: 'center',
          align: 'start',
          gap: 16,
        },
        [
          title(ctx, heading, { look: 'tightWide' }),
          n('BlocksText', { body: rich(p.body), look: 'story' }),
          ...link('quiet'),
        ],
      ),
    ]),
  ])
}

export function statCounter(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  return band(ctx, p, { top: 32, bottom: space(p.padding_bottom, 64) }, [
    n('BlocksGroup', { _name: 'Numbers', surface: 'panel', mobileWidth: 'fill' }, [
      n(
        'BlocksGrid',
        { columns: 4, tabletColumns: 2, phoneColumns: '2', gap: 0, lines: true },
        (p.blocks ?? []).map(({ settings: s }) =>
          n(
            'BlocksGroup',
            {
              _name: text(s.label) || 'Number',
              padding: 36,
              phonePadding: 16,
              mobileWidth: 'fill',
            },
            [
              n('KitStat', {
                value: String(s.value ?? ''),
                before: text(s.prefix),
                after: text(s.suffix),
                label: text(s.label),
                alignment: 'left',
                size: 'figure',
              }),
            ],
          ),
        ),
      ),
    ]),
  ])
}

/** Live, a pile of cards that takes the top one off every few seconds; here the moving wall. */
export function reviewStack(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const label = text(p.link_label)
  const href = text(p.link)
  return band(
    ctx,
    p,
    { top: space(p.padding_top, 48), bottom: space(p.padding_bottom, 48), needsReviews: true },
    [
      n('KitColumns', { columns: 2, ratio: '1:1', gap: 48 }, [
        n(
          'BlocksGroup',
          { _name: 'Words', width: 'fill', mobileWidth: 'fill', align: 'start', gap: 16 },
          [
            ...(text(p.kicker) ? [kicker(ctx, text(p.kicker))] : []),
            title(ctx, text(p.heading)),
            n('KitRating', { source: 'store', size: 'large', alignment: 'left' }),
            ...(label && href ? [button(ctx, 'quiet', { label, href })] : []),
          ],
        ),
        n('BlocksGroup', { _name: 'Reviews', width: 'fill', mobileWidth: 'fill' }, [
          n('KitReviewCards', {
            limit: 8,
            minRating: 4,
            layout: 'wall',
            speed: 60,
            showProduct: true,
            showPhoto: false,
            raised: true,
          }),
        ]),
      ]),
    ],
  )
}

export function imageGallery(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const photos = (p.blocks ?? []).flatMap(({ settings: s }) => {
    const photo = s.image as Picture
    return photo?.url ? [{ photo: { ...photo, alt: photo.alt || text(s.caption) } }] : []
  })
  return band(
    ctx,
    p,
    { top: space(p.padding_top, 32), bottom: space(p.padding_bottom, 64), gap: 32 },
    [
      ...(text(p.heading) ? [title(ctx, text(p.heading))] : []),
      n('KitPhotos', { photos, layout: photos.length === 3 ? 'feature' : 'even' }),
    ],
  )
}

const STATUS: Record<string, string> = { shipped: 'done', in_progress: 'now', planned: 'planned' }
/** The timeline's entries from the section's own blocks. */
export const timelineEntries = (p: LiquidProps) =>
  (p.blocks ?? []).map(({ settings: s }) => ({
    when: text(s.period),
    title: text(s.title),
    text: rich(s.text),
    status: STATUS[text(s.status)] ?? 'planned',
    picture: { url: '', alt: '', ...(s.image as object | undefined) },
    link: text(s.link),
    linkLabel: text(s.link_label),
  }))

export function journey(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const edge = space(px(p.padding_top, 64), 64) + 64
  return band(ctx, p, { top: edge, bottom: edge, gap: 36 }, [
    ...(text(p.heading) ? [title(ctx, text(p.heading), { look: 'tightWide' })] : []),
    n('KitTimeline', { entries: timelineEntries(p), note: text(p.disclaimer), layout: 'cards' }),
  ])
}

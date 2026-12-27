import { ImageResponse } from 'next/og'
import type { NextRequest } from 'next/server'
import ShareCard, { type ShareCardData } from '@/components/recap/share-card'
import { MARKET_HEADERS } from '@/lib/markets'
import { cardFonts, cardPhoto } from '@/lib/recap-card-assets'
import { recapCopy } from '@/lib/recap-copy'
import { loadRecap } from '@/lib/recap-view'

type Context = { params: Promise<{ storeId: string; token: string }> }

const SIZES = { story: { width: 1080, height: 1920 }, square: { width: 1080, height: 1080 } }

/**
 * The share card picture of a recap (`/recap/<token>/card?format=story|square&name=1`): a PNG
 * with orders, items, rank and badges, never money. The first name shows only with `name=1`
 * and while the shop lets it.
 */
export async function GET(request: NextRequest, { params }: Context) {
  const { storeId, token } = await params
  const loaded = await loadRecap(storeId, token)
  if (loaded.kind !== 'ok') return new Response('Not found', { status: 404 })
  const { view } = loaded
  const { story } = view
  const format = request.nextUrl.searchParams.get('format') === 'square' ? 'square' : 'story'
  const showName = view.shareFirstName && request.nextUrl.searchParams.get('name') !== '0'
  const copy = recapCopy(request.headers.get(MARKET_HEADERS.locale))
  const host =
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || request.nextUrl.host
  const rank = story.slides.find((s) => s.id === 'rank')
  const product = story.slides.find((s) => s.id === 'product' || s.id === 'pick')
  const badges = [
    story.badges.brand ? copy.card.fan(story.badges.brand) : null,
    story.badges.bucket ? copy.hour.lines[story.badges.bucket].badge : null,
  ].filter((b): b is string => b !== null)
  const [fonts, photo] = await Promise.all([
    cardFonts(),
    cardPhoto(product && 'image' in product ? product.image : null),
  ])
  const card: ShareCardData = {
    format,
    year: story.year,
    name: showName ? story.firstName : null,
    orders: story.orders,
    items: story.items,
    topPercent: rank?.id === 'rank' ? rank.topPercent : null,
    badges,
    photo,
    storeName: view.storeName,
    site: `${host.replace(/^www\./, '')}/recap`,
  }
  return new ImageResponse(
    <ShareCard card={card} copy={copy} font={fonts.length ? 'Inter' : 'sans-serif'} />,
    {
      ...SIZES[format],
      fonts,
      headers: {
        'Cache-Control': 'private, max-age=300',
        'X-Robots-Tag': 'noindex, nofollow, noarchive',
        'Referrer-Policy': 'no-referrer',
      },
    },
  )
}

import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import RecapEnded from '@/components/recap/recap-ended'
import RecapPlayer from '@/components/recap/recap-player'
import { MARKET_HEADERS } from '@/lib/markets'
import { recapCopy } from '@/lib/recap-copy'
import { loadRecap } from '@/lib/recap-view'

type Props = { params: Promise<{ storeId: string; token: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { storeId, token } = await params
  const loaded = await loadRecap(storeId, token)
  const copy = recapCopy((await headers()).get(MARKET_HEADERS.locale))
  const title =
    loaded.kind === 'ok'
      ? copy.pageTitle(loaded.view.storeName, loaded.view.story.year)
      : copy.ended.title
  return { title, robots: { index: false, follow: false, nocache: true } }
}

/**
 * A customer's Year recap (`/recap/<token>`): the signed link opens it without signing in,
 * until the link's end date. An ended link says so; any other token is a plain 404.
 */
export default async function RecapPage({ params }: Props) {
  // Hooks
  const { storeId, token } = await params
  const locale = (await headers()).get(MARKET_HEADERS.locale)
  const loaded = await loadRecap(storeId, token, { issueCode: true })

  // Early returns
  if (loaded.kind === 'missing') notFound()
  if (loaded.kind === 'ended') return <RecapEnded copy={recapCopy(locale)} />

  // Render logic
  return <RecapPlayer view={loaded.view} locale={locale} />
}

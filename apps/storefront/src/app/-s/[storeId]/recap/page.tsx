import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import AccountFrame from '@/components/account/account-frame'
import PageStyles from '@/components/theme/page-styles'
import { recapOtherAccountAction } from '@/lib/account-actions'
import { requireCustomer } from '@/lib/customer-session'
import { MARKET_HEADERS } from '@/lib/markets'
import { recapCopy } from '@/lib/recap-copy'
import { recapStartFor } from '@/lib/recap-view'

type RecapStartPageProps = { params: Promise<{ storeId: string }> }

export async function generateMetadata(): Promise<Metadata> {
  const copy = recapCopy((await headers()).get(MARKET_HEADERS.locale))
  return { title: copy.start.pageTitle, robots: { index: false, follow: false } }
}

/**
 * `/recap`: one link a shop can post anywhere (Instagram, a banner, a WhatsApp status). The
 * shopper signs in with the usual code and lands on their own private recap; nobody else's
 * story can open from here. No orders in the recap year: a short note instead.
 */
export default async function RecapStartPage({ params }: RecapStartPageProps) {
  // Hooks
  const { storeId } = await params
  const me = await requireCustomer(storeId, '/recap')
  const copy = recapCopy((await headers()).get(MARKET_HEADERS.locale))
  const start = await recapStartFor(storeId, me.id)

  // Early returns
  if (start.kind === 'off') notFound()
  if (start.kind === 'ready') redirect(`/recap/${start.token}`)

  // Derived
  const title = start.kind === 'ended' ? copy.ended.title : copy.start.noneTitle
  const body = start.kind === 'ended' ? copy.ended.body : copy.start.noneBody(start.year)

  // Render logic
  return (
    <AccountFrame storeId={storeId}>
      <PageStyles page="page:account" />
      {/* Centred by flex, not `mx-auto`: an unlayered `* { margin: 0 }` reset beats margin utilities. */}
      <div className="flex justify-center py-12">
        <div className="flex w-full max-w-[30rem] flex-col items-center gap-4 text-center">
          <h1 className="h2">{title}</h1>
          <p className="text-body text-muted">{body}</p>
          <Link href="/" className="btn btn--primary">
            <span className="btn__label">{copy.start.shop}</span>
          </Link>
          {start.kind === 'none' ? (
            <form action={recapOtherAccountAction}>
              {/* `!`: the theme's base rule strips a button's border and background. */}
              <button type="submit" className="text-body underline! bg-transparent! cursor-pointer">
                {copy.start.otherAccount}
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </AccountFrame>
  )
}

import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Link from 'next/link'
import AccountFrame from '@/components/account/account-frame'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import HelpContact from '@/components/help/help-contact'
import HelpFaq from '@/components/help/help-faq'
import HelpStillCard from '@/components/help/help-still-card'
import HelpTabs, { type HelpTab } from '@/components/help/help-tabs'
import PageStyles from '@/components/theme/page-styles'
import { helpContent } from '@/data/help'
import { ACCOUNT_INTRO, ACCOUNT_LINK, ACCOUNT_TITLE } from '@/lib/account-classes'
import { faqTopics, helpWords, starterFaqs } from '@/lib/help-faq'
import { loadHelpPage } from '@/lib/help-page'
import { storeNameFor } from '@/lib/loyalty-view'
import { MARKET_HEADERS } from '@/lib/markets'
import { pageShare } from '@/lib/page-share'
import { marketCanonical } from '@/lib/seo'

type HelpPageProps = {
  params: Promise<{ storeId: string }>
  searchParams: Promise<{ tab?: string | string[] }>
}

export async function generateMetadata({ params }: HelpPageProps): Promise<Metadata> {
  const { storeId } = await params
  const siteName = await storeNameFor(storeId)
  return pageShare(storeId, {
    siteName,
    title: helpContent.metaTitle,
    description: helpContent.metaDescription(siteName),
    url: await marketCanonical('/help'),
  })
}

/**
 * Help (Figma 1435:15168): FAQ and Contact us tabs in the account's look, open to everyone. The
 * questions are the merchant's "FAQ" content entries, or the starter list written from the
 * shop's settings until there are some; contact rows come from Settings › General.
 */
export default async function HelpPage({ params, searchParams }: HelpPageProps) {
  const { storeId } = await params
  const { tab } = await searchParams
  const current: HelpTab = tab === 'contact' ? 'contact' : 'faq'
  const locale = (await headers()).get(MARKET_HEADERS.locale) ?? 'en'
  const copy = helpWords(locale)
  const data = await loadHelpPage(storeId)
  const items = data.entries.length > 0 ? data.entries : starterFaqs(data.facts, copy)

  return (
    <AccountFrame storeId={storeId}>
      <PageStyles page="page:help" />
      <div className="mx-auto! flex w-full max-w-[60rem] flex-col gap-4 sm:gap-6">
        <header className="flex flex-col gap-1.5">
          <Link href="/account" className={`${ACCOUNT_LINK} -my-2 self-start text-ck-muted!`}>
            <CheckoutIcon name="back" className="size-3.5" />
            {copy.back}
          </Link>
          <h1 className={ACCOUNT_TITLE}>{copy.title}</h1>
          <p className={ACCOUNT_INTRO}>{copy.intro}</p>
        </header>
        <HelpTabs current={current} copy={copy} />
        {current === 'faq' ? (
          <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <HelpFaq items={items} topics={faqTopics(items)} copy={copy.faq} />
            <aside className="lg:sticky lg:top-6">
              <HelpStillCard contact={data.contact} copy={copy.still} />
            </aside>
          </div>
        ) : (
          <HelpContact contact={data.contact} copy={copy.contact} />
        )}
      </div>
    </AccountFrame>
  )
}

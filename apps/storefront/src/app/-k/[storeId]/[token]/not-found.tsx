import { headers } from 'next/headers'
import { CK_HEADING } from '@/lib/checkout-classes'
import { contractCopy } from '@/lib/contract-copy'
import { MARKET_HEADERS } from '@/lib/markets'

/** One answer for every link that does not work, so it tells nobody why. */
export default async function NotFound() {
  // Hooks
  const { notFound: copy } = contractCopy((await headers()).get(MARKET_HEADERS.locale))

  // Render logic
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 px-4 pb-24 text-center">
      <h1 className={`${CK_HEADING} text-[1.5rem]!`}>{copy.title}</h1>
      <p className="max-w-[24rem] text-ck-muted">{copy.body}</p>
    </main>
  )
}

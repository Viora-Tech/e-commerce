import { ORPCError } from '@orpc/server'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import SerialUnitPage from '@/components/serials/serial-unit-page'
import { serialsContent } from '@/data/serials'
import { appRouter, call, serverContext } from '@/lib/api'
import { orMissing } from '@/lib/store-guard'

export const metadata: Metadata = { title: serialsContent.heading }

type Props = { params: Promise<{ id: string }> }

export default async function Page({ params }: Props) {
  const { id } = await params
  const context = await serverContext()
  const unit = await call(appRouter.serials.get, { id }, { context }).catch((err: unknown) => {
    if (err instanceof ORPCError && err.code === 'NOT_FOUND') notFound()
    // A malformed id in the address is "Page not found" too.
    if (orMissing(err) === null) notFound()
    throw err
  })
  // "Start a replacement" only where the shop takes warranty claims and the customer has the unit.
  // A member who may not read orders is refused here, which leaves the button out.
  const taken =
    unit.status === 'sold' && unit.order
      ? await call(appRouter.aftercare.summary, undefined, { context }).catch(() => null)
      : null

  return <SerialUnitPage unit={unit} claims={taken?.warranty ?? false} />
}

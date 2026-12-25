import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import DomainsSettings from '@/components/domains/domains-settings'
import { appRouter, call, serverContext } from '@/lib/api'

export const metadata: Metadata = { title: 'Domains' }

export default async function Page() {
  const context = await serverContext()
  const [domains, config] = await Promise.all([
    call(appRouter.domains.list, undefined, { context }),
    call(appRouter.store.serverConfig, undefined, { context }),
  ])
  // `domains.list` already needs settings.read, so the records are always here.
  if (!config.domains) notFound()
  return (
    <DomainsSettings
      domains={domains}
      apexRedirectOnly={config.domains.apexRedirectOnly}
      targets={config.domains.targets}
    />
  )
}

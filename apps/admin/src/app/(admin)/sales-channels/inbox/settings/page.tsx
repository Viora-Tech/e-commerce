import type { Metadata } from 'next'
import InboxGate from '@/components/inbox/inbox-gate'
import SettingsPage from '@/components/inbox/settings-page'
import { read } from '@/components/sales-channels/server-read'
import { appRouter, call, serverContext } from '@/lib/api'

export const metadata: Metadata = { title: 'Inbox settings' }

type PageProps = { searchParams: Promise<{ section?: string | string[] }> }

export default async function Page({ searchParams }: PageProps) {
  const { section } = await searchParams
  const context = await serverContext()
  const view = await read(call(appRouter.inbox.settings.get, undefined, { context }))
  return (
    <InboxGate view={view}>
      {(v) => (
        <SettingsPage
          settings={v.settings}
          timeZone={v.timeZone}
          section={typeof section === 'string' ? section : undefined}
        />
      )}
    </InboxGate>
  )
}

import { inboxSettingsQuery } from '@spa/lib/sales-channels-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import InboxGate from '@/components/inbox/inbox-gate'
import SettingsPage from '@/components/inbox/settings-page'

const text = (v: unknown) => (typeof v === 'string' ? v : undefined)

/** Inbox › Settings: the Next page's SettingsPage, unchanged. */
export default function InboxSettingsRoutePage() {
  // Hooks
  const section = useLocation({ select: (l) => text((l.search as { section?: unknown }).section) })
  const { data } = useSuspenseQuery(inboxSettingsQuery())

  // Render logic
  return (
    <InboxGate view={data}>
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

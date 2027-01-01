'use client'

import { Bell, Inbox, Palette, PlugConnect, SquareTerminal, UserRound } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useQueryState } from 'nuqs'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import HelpFooter from '@/components/payments/help-footer'
import HealthLine from '@/components/settings/health-line'
import SettingsDrill from '@/components/settings/settings-drill'
import SettingsDrillPanel from '@/components/settings/settings-drill-panel'
import SettingsSectionsHome from '@/components/settings/settings-sections-home'
import { SETTINGS_SKELETON_ROWS } from '@/components/settings/settings-skeleton-rows'
import SettingsTable from '@/components/settings/settings-table'
import WhatsThisHelp from '@/components/settings/whats-this-help'
import LoadFailed from '@/components/states/load-failed'
import { emailBrandingContent } from '@/data/email-branding'
import { type MessageGroupId, notificationsSettingsContent } from '@/data/notifications'
import { senderEmailContent } from '@/data/sender-email'
import { settingsRowsContent } from '@/data/settings-rows'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import AdvancedSection from './advanced-section'
import MessageRow from './message-row'
import SenderEmailCard from './sender-email-card'
import SendingCard from './sending-card'
import type { MessageRowData, NotificationsOverview, SenderEmailOverview } from './types'
import { useSendTest } from './use-send-test'

type MessageId = Parameters<typeof api.notifications.setMessage>[0]['id']

const GROUPS: MessageGroupId[] = [
  'orders',
  'returns',
  'transfer',
  'preorder',
  'manual',
  'account',
  'app',
]

/** Advanced (the developer log) only exists while developing. */
const DEV = process.env.NODE_ENV !== 'production'

/** "3 of 5 on" for a list of messages. */
function countOn(list: MessageRowData[], label: (on: number, total: number) => string): string {
  return label(list.filter((m) => m.on).length, list.length)
}

/**
 * Settings → Notifications, Shopify-style (#147): a status line, then rows for every message
 * customers get (on/off, Preview, Send me a test), the messages that go to you, the sender
 * email, how messages are sent and a developer-only Advanced, each opening in place (`?open=`).
 */
export default function NotificationsPage() {
  // Hooks
  const senderEmailCopy = useCopy(senderEmailContent)
  const copy = useCopy(notificationsSettingsContent)
  const rowsCopy = useCopy(settingsRowsContent)
  const brandingCopy = useCopy(emailBrandingContent)
  const [data, setData] = useState<NotificationsOverview | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [senderEmail, setSenderEmail] = useState<SenderEmailOverview | null>(null)
  const [openRow] = useQueryState('open')

  const { failed, retry } = useLoad(async () => {
    const overview = await api.notifications.overview()
    setData(overview)
    return overview
  })
  const { testing, sendTest } = useSendTest(data)
  // The Sender email row shows the address (#68); reload it on the way back from its detail.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `openRow` re-runs the load
  useEffect(() => {
    api.notifications
      .senderEmail()
      .then(setSenderEmail)
      .catch(() => undefined)
  }, [openRow])

  // Helpers
  const reload = async () => {
    setData(await api.notifications.overview())
  }

  const patchMessage = (id: string, patch: Partial<MessageRowData>) =>
    setData((d) =>
      d ? { ...d, messages: d.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) } : d,
    )

  const rows = (group: MessageGroupId) => (data?.messages ?? []).filter((m) => m.group === group)
  const renderRows = (list: MessageRowData[], heading?: string, description?: string) => (
    <SettingsTable
      heading={heading}
      description={description}
      actions
      total={list.length}
      columns={[
        { label: copy.list.columns.message },
        { label: copy.list.columns.sentOn },
        { label: copy.list.columns.status, center: true },
      ]}
    >
      {list.map((m) => (
        <MessageRow
          key={m.id}
          message={m}
          saving={saving === m.id}
          testing={testing === m.id}
          onToggle={(on) => handleToggle(m, on)}
          onTest={() => void sendTest(m.id)}
        />
      ))}
    </SettingsTable>
  )

  // Event handlers
  const handleToggle = async (m: MessageRowData, on: boolean) => {
    setSaving(m.id)
    patchMessage(m.id, { on })
    try {
      await api.notifications.setMessage({ id: m.id as MessageId, on })
      toast.success(copy.list.saved(copy.messages[m.id]?.name ?? m.id, on))
    } catch {
      patchMessage(m.id, { on: !on })
      toast.error(copy.list.saveFailed)
    } finally {
      setSaving(null)
    }
  }

  // Early returns
  if (failed && !data) return <LoadFailed failed={failed} onRetry={retry} />
  if (!data) return <SectionPageSkeleton rows={SETTINGS_SKELETON_ROWS.notifications} />

  // Render logic
  // The platform's SES account sends for the store when it has no email app of its own.
  const emailOn = data.channels.email.state === 'connected' || data.platformEmail
  const whatsappOn = data.channels.whatsapp.state === 'connected'
  const r = rowsCopy.notifications
  const customerMessages = data.messages.filter((m) => m.group !== 'you')
  const channels = [emailOn ? r.email : null, whatsappOn ? r.whatsapp : null].filter(
    (c) => c !== null,
  )
  const drillRows = [
    {
      id: 'messages',
      title: r.customers,
      value: countOn(customerMessages, r.countOn),
      help: copy.list.help,
    },
    {
      id: 'you',
      title: r.you,
      value: countOn(rows('you'), r.countOn),
      help: copy.groups.you.help,
    },
    {
      id: 'sender',
      title: r.sender,
      help: senderEmailCopy.help,
      value: senderEmail ? (senderEmail.sender?.email ?? r.senderNotSet) : undefined,
    },
    {
      id: 'how-messages-are-sent',
      title: r.sending,
      help: copy.sending.help,
      value: channels.length ? channels.join(', ') : r.notConnected,
    },
    ...(DEV ? [{ id: 'advanced', title: r.advanced, value: r.advancedValue }] : []),
  ]

  const value: Record<string, string | undefined> = Object.fromEntries(
    drillRows.map((row) => [row.id, row.value]),
  )
  const home = (
    <SettingsSectionsHome
      sections={[
        {
          id: 'notifications-sender',
          heading: r.senderHeading,
          description: senderEmailCopy.help,
          rows: [
            { id: 'sender', icon: <Inbox />, title: r.sender, value: value.sender },
            {
              id: 'how-messages-are-sent',
              icon: <PlugConnect />,
              title: r.sending,
              hint: r.sendingHint,
              value: value['how-messages-are-sent'],
            },
          ],
        },
        {
          id: 'notifications-messages',
          heading: r.messagesHeading,
          rows: [
            {
              id: 'messages',
              icon: <UserRound />,
              title: r.customers,
              hint: r.customersHint,
              value: value.messages,
            },
            { id: 'you', icon: <Bell />, title: r.you, hint: r.youHint, value: value.you },
          ],
        },
        ...(DEV
          ? [
              {
                id: 'notifications-advanced',
                heading: r.advanced,
                rows: [
                  {
                    id: 'advanced',
                    icon: <SquareTerminal />,
                    title: r.advanced,
                    hint: r.advancedHint,
                  },
                ],
              },
            ]
          : []),
      ]}
    />
  )

  return (
    <div className="flex flex-col gap-4">
      <SettingsDrill
        home={home}
        rows={drillRows}
        backLabel={r.back}
        header={{
          title: copy.title,
          subtitle: (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {copy.intro}
              <WhatsThisHelp
                trigger={copy.whatsThis.trigger}
                title={copy.whatsThis.title}
                body={copy.whatsThis.body}
              />
            </span>
          ),
        }}
        before={
          <HealthLine
            tone={emailOn ? 'ok' : 'warn'}
            title={
              emailOn
                ? whatsappOn
                  ? copy.status.readyWhatsapp
                  : copy.status.ready
                : copy.status.notReady
            }
            help={emailOn ? null : copy.status.notReadyHelp}
            action={
              emailOn ? null : (
                <Button
                  nativeButton={false}
                  render={
                    <Link href={`${routes.settings.notifications()}?open=how-messages-are-sent`} />
                  }
                >
                  <PlugConnect aria-hidden="true" />
                  {copy.status.connectEmail}
                </Button>
              )
            }
          />
        }
      >
        <SettingsDrillPanel id="messages">
          <DataCard
            title={brandingCopy.title}
            action={
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<Link href={routes.settings.emailBranding()} />}
              >
                <Palette aria-hidden="true" />
                {brandingCopy.open}
              </Button>
            }
          >
            <p className="text-body text-muted-foreground">{brandingCopy.openHelp}</p>
          </DataCard>
          {GROUPS.map((g) => {
            const list = rows(g)
            if (list.length === 0) return null
            return <div key={g}>{renderRows(list, copy.groups[g].title, copy.groups[g].help)}</div>
          })}
        </SettingsDrillPanel>

        <SettingsDrillPanel id="you">{renderRows(rows('you'))}</SettingsDrillPanel>

        <SettingsDrillPanel id="sender">
          <SenderEmailCard />
        </SettingsDrillPanel>

        <SettingsDrillPanel id="how-messages-are-sent">
          <SendingCard
            email={data.channels.email}
            whatsapp={data.channels.whatsapp}
            platformEmail={data.platformEmail}
          />
        </SettingsDrillPanel>

        {DEV ? (
          <SettingsDrillPanel id="advanced">
            <AdvancedSection devLog={data.devLog} onChanged={reload} />
          </SettingsDrillPanel>
        ) : null}
      </SettingsDrill>
      <HelpFooter page="notifications" />
    </div>
  )
}

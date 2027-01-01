'use client'

import { CircleCheck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import Link from '@/components/layout/link'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import { appsContent } from '@/data/apps'
import { notificationsSettingsContent } from '@/data/notifications'
import { whatsappAppContent } from '@/data/whatsapp-app'
import { whatsappHomeContent } from '@/data/whatsapp-home'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import AutomationRow from './automation-row'
import PhonePreview from './phone-preview'
import SetupChecklistCard from './setup-checklist-card'
import StatsCard from './stats-card'
import { automationsOf, type Setup, setupComplete, type Templates } from './whatsapp-state'

/** The four headline automations Home lists (CK's dashboard cards). */
const HEADLINE = ['checkout_recovery', 'order_placed', 'order_shipped', 'cod_confirm']

/**
 * Apps → WhatsApp → Home (CK: WhatsApp Marketing & Chat's dashboard): the setup checklist until
 * it is done, the period's figures (sent, delivered, read, replies, failed, cart revenue), the
 * headline automations with their state, and the order messages on a phone.
 */
export default function WhatsappHomePage() {
  // Hooks
  const copy = useCopy(whatsappHomeContent)
  const router = useRouter()
  const appCopy = useCopy(whatsappAppContent)
  const apps = useCopy(appsContent)
  const settingsCopy = useCopy(notificationsSettingsContent)
  const setup = useLoad<Setup>(() => api.platformApps.whatsappSetup())
  const templates = useLoad<Templates>(() => api.platformApps.whatsappTemplates())

  // Helpers
  const nameOf = (id: string) =>
    (settingsCopy.messages as Record<string, { name: string }>)[id]?.name ?? id

  // Early returns
  const words = copy.home
  const header = (
    <PageHeader
      title={words.title}
      summary={words.intro}
      actions={
        <>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.salesChannels.inboxConversations()} />}
          >
            {words.inbox}
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.apps.page('whatsapp', 'messages')} />}
          >
            {words.log}
          </Button>
        </>
      }
    />
  )
  if (!setup.data) {
    return (
      <div className="flex flex-col gap-5">
        {header}
        {setup.failed ? (
          <LoadFailedState size="page" heading={apps.couldNotLoad.page} onRetry={setup.retry} />
        ) : (
          <>
            <DataCardSkeleton fields={0} lines={4} />
            <DataCardSkeleton fields={0} lines={3} />
          </>
        )}
      </div>
    )
  }

  // Render logic
  const done = setupComplete(setup.data, templates.data)
  const headline = automationsOf(setup.data, templates.data).filter((a) => HEADLINE.includes(a.id))
  const automationsHref = routes.apps.page('whatsapp', 'automations')

  return (
    <div className="flex flex-col gap-5">
      {header}
      <PageColumns
        main={
          <div className="flex flex-col gap-4">
            {done ? (
              <p className="flex items-center gap-2 text-caption text-muted-foreground">
                <CircleCheck className="size-4 text-success" aria-hidden="true" />
                {words.setupDone} · {appCopy.setup.doneIntro}
              </p>
            ) : (
              <SetupChecklistCard
                setup={setup.data}
                templates={templates.data}
                onTemplates={templates.setData}
              />
            )}
            <StatsCard />
            <DataCard
              title={words.automations}
              subtitle={words.automationsHelp}
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  nativeButton={false}
                  render={<Link href={automationsHref} />}
                >
                  {words.allAutomations}
                </Button>
              }
              flush
            >
              {!templates.data && !templates.failed ? (
                <div className="border-hairline border-t p-4">
                  <DataCardSkeleton fields={0} lines={3} />
                </div>
              ) : (
                <ul>
                  {headline.map((a) => (
                    <AutomationRow
                      key={a.id}
                      name={nameOf(a.id)}
                      when={a.template?.name ?? ''}
                      on={a.on}
                      onLabel={copy.automations.on}
                      offLabel={copy.automations.off}
                      status={
                        a.template && templates.data?.statusKnown
                          ? {
                              key: a.template.status,
                              label:
                                copy.automations.status[a.template.status] ?? a.template.status,
                            }
                          : null
                      }
                      selected={false}
                      onSelect={() => router.push(automationsHref)}
                    />
                  ))}
                </ul>
              )}
            </DataCard>
          </div>
        }
        side={
          <DataCard title={words.previewTitle}>
            <PhonePreview
              name={setup.data.connection.verifiedName || setup.data.storeName}
              subtitle={copy.phone.business}
              day={copy.phone.today}
              messages={setup.data.previews.map((p) => p.text)}
              label={appCopy.setup.previewHelp}
            />
          </DataCard>
        }
      />
    </div>
  )
}

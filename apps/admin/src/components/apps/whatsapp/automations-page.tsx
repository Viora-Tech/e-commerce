'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import Link from '@/components/layout/link'
import NoticeBar from '@/components/layout/notice-bar'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import { appsContent } from '@/data/apps'
import { notificationsSettingsContent } from '@/data/notifications'
import { whatsappHomeContent } from '@/data/whatsapp-home'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import AutomationRow from './automation-row'
import PhonePreview from './phone-preview'
import {
  AUTOMATION_GROUPS,
  type Automation,
  automationsOf,
  type Setup,
  type Templates,
} from './whatsapp-state'

/**
 * Apps → WhatsApp → Automations (CK: WhatsApp Marketing & Chat's Automations screen): every
 * message that goes out on its own, grouped as cart recovery, order alerts, cash on delivery and
 * the rest, each with its on/off state and template status. Pressing one shows its message on a
 * phone beside the list, with where to switch it.
 */
export default function WhatsappAutomationsPage() {
  // Hooks
  const copy = useCopy(whatsappHomeContent)
  const apps = useCopy(appsContent)
  const settingsCopy = useCopy(notificationsSettingsContent)
  const setup = useLoad<Setup>(() => api.platformApps.whatsappSetup())
  const templates = useLoad<Templates>(() => api.platformApps.whatsappTemplates())
  const [picked, setPicked] = useState<string | null>(null)

  // Helpers
  const messageCopy = (id: string) =>
    (settingsCopy.messages as Record<string, { name: string; when?: string }>)[id]

  const whenOf = (a: Automation) =>
    a.group === 'recovery'
      ? copy.automations.recoveryWhen
      : a.group === 'cod'
        ? copy.automations.codWhen
        : (messageCopy(a.id)?.when ?? '')
  const manageHref = (a: Automation) =>
    a.group === 'recovery' ? routes.orders.abandonedCheckouts() : routes.settings.notification(a.id)

  // Early returns
  const words = copy.automations
  const header = <PageHeader title={words.title} summary={words.intro} />
  if (!setup.data) {
    return (
      <div className="flex flex-col gap-5">
        {header}
        {setup.failed ? (
          <LoadFailedState size="page" heading={apps.couldNotLoad.page} onRetry={setup.retry} />
        ) : (
          <DataCardSkeleton fields={0} lines={6} />
        )}
      </div>
    )
  }

  // Render logic
  const list = automationsOf(setup.data, templates.data)
  const chosen: Automation | undefined = list.find((a) => a.id === picked) ?? list[0]
  const chosenCopy = chosen ? messageCopy(chosen.id) : undefined
  return (
    <div className="flex flex-col gap-5">
      {header}
      {setup.data.connected ? null : <NoticeBar>{words.notConnected}</NoticeBar>}
      <PageColumns
        main={
          <div className="flex flex-col gap-4">
            {!templates.data && !templates.failed ? (
              <DataCardSkeleton fields={0} lines={6} />
            ) : null}
            {AUTOMATION_GROUPS.map((group) => {
              const rows = list.filter((a) => a.group === group)
              if (rows.length === 0) return null
              return (
                <DataCard key={group} title={words.groups[group]} count={rows.length} flush>
                  <ul>
                    {rows.map((a) => (
                      <AutomationRow
                        key={a.id}
                        name={messageCopy(a.id)?.name ?? a.id}
                        when={whenOf(a)}
                        on={a.on}
                        onLabel={words.on}
                        offLabel={words.off}
                        status={
                          a.template && templates.data?.statusKnown
                            ? {
                                key: a.template.status,
                                label: words.status[a.template.status] ?? a.template.status,
                              }
                            : null
                        }
                        selected={chosen?.id === a.id}
                        onSelect={() => setPicked(a.id)}
                      />
                    ))}
                  </ul>
                </DataCard>
              )
            })}
          </div>
        }
        side={
          chosen ? (
            <DataCard
              title={chosenCopy?.name ?? chosen.id}
              subtitle={chosen.template ? `${words.template}: ${chosen.template.name}` : undefined}
              bodyClassName="flex flex-col gap-4"
            >
              <PhonePreview
                name={setup.data.connection.verifiedName || setup.data.storeName}
                subtitle={copy.phone.business}
                day={copy.phone.today}
                messages={chosen.template ? [chosen.template.preview] : []}
                label={words.preview}
              />
              <Button
                variant="outline"
                nativeButton={false}
                render={<Link href={manageHref(chosen)} />}
              >
                {chosen.group === 'recovery' ? words.openAbandoned : words.manage}
              </Button>
            </DataCard>
          ) : (
            <NoticeBar>{words.previewEmpty}</NoticeBar>
          )
        }
      />
    </div>
  )
}

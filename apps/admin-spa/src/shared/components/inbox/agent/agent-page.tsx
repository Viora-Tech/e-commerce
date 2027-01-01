'use client'

import type { InboxAiSettings } from '@commerce/core/inbox'
import { permissions } from '@commerce/core/permissions'
import { Inbox } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import Link from '@/components/layout/link'
import SaveBar from '@/components/layout/save-bar'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { inboxContent } from '@/data/inbox'
import { inboxAgentContent } from '@/data/inbox-agent'
import { inboxHomeContent } from '@/data/inbox-home'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import AgentCapabilities from './agent-capabilities'
import AgentExtras from './agent-extras'
import AgentPersonaCard from './agent-persona-card'
import AgentTrainingCard from './agent-training-card'

type AgentPageProps = {
  ai: InboxAiSettings
  /** Active products the agent can recommend. */
  products: number
}

/**
 * Sales channels › Inbox › Agent, copied from Shopify Inbox's Agent page (1 Dec 2026): the slim
 * "Inbox / Agent" bar with View conversations and ⋯, "Improve your agent with training", the
 * Persona and the Capabilities; then our store notes and question buttons. One save bar saves it.
 */
export default function AgentPage({ ai, products }: AgentPageProps) {
  // Hooks
  const copy = useCopy(inboxAgentContent)
  const home = useCopy(inboxHomeContent)
  const settings = useCopy(inboxContent)
  const { hasPermission } = usePermissions()
  const [saved, setSaved] = useState(ai)
  const [form, setForm] = useState(ai)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleSave = async () => {
    setSaving(true)
    try {
      const next = await api.inbox.settings.save({ ai: form })
      setSaved(next.ai)
      setForm(next.ai)
      toast.success(settings.settings.saved)
    } catch (err) {
      toast.error(errorText(err, settings.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const canManage = hasPermission(permissions.INBOX_MANAGE)
  const dirty = JSON.stringify(form) !== JSON.stringify(saved)

  return (
    <>
      <SaveBar
        open={dirty && canManage}
        message={settings.settings.unsaved}
        saveLabel={settings.settings.save}
        discardLabel={settings.settings.discard}
        onSave={handleSave}
        onDiscard={() => setForm(saved)}
        saving={saving}
      />
      <MarketsTopBar
        section={{ label: home.section, href: routes.salesChannels.inbox(), icon: Inbox }}
        back={routes.salesChannels.inbox()}
        current={copy.title}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              nativeButton={false}
              render={<Link href={routes.salesChannels.inboxConversations()} />}
            >
              {copy.viewConversations}
            </Button>
            <ActionMenu
              label={copy.more}
              trigger="kebab"
              items={[
                { label: copy.menu.settings, href: routes.salesChannels.inboxSettings() },
                { label: copy.menu.knowledge, href: routes.salesChannels.inboxKnowledge() },
              ]}
            />
          </>
        }
      />
      <fieldset
        disabled={!canManage}
        className="mx-auto flex w-full max-w-[40rem] min-w-0 flex-col gap-6"
      >
        <AgentTrainingCard />
        <AgentPersonaCard value={form.voice} onChange={(voice) => setForm({ ...form, voice })} />
        <AgentCapabilities
          products={products}
          learn={form.learn}
          onLearnChange={(learn) => setForm({ ...form, learn })}
        />
        <AgentExtras value={form} onChange={setForm} />
      </fieldset>
    </>
  )
}

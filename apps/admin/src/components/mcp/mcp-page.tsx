'use client'

import type { ApiGrantView, McpOverview } from '@commerce/core'
import type { McpSettings } from '@commerce/core/api-access'
import { History, LayoutGrid, Lock, PlugConnect, ShieldCheck } from '@commerce/ui/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import SaveBar from '@/components/layout/save-bar'
import SettingsDrill from '@/components/settings/settings-drill'
import SettingsDrillPanel from '@/components/settings/settings-drill-panel'
import SettingsSectionsHome from '@/components/settings/settings-sections-home'
import { mcpContent } from '@/data/mcp'
import { settingsContent } from '@/data/settings'
import { settingsRowsContent } from '@/data/settings-rows'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import CreateTokenDialog from './create-token-dialog'
import McpConnectGuide from './mcp-connect-guide'
import McpConnectedApps from './mcp-connected-apps'
import McpPermissionsCard from './mcp-permissions-card'
import McpStatusCard from './mcp-status-card'
import McpTokensCard from './mcp-tokens-card'
import RevokeGrantDialog from './revoke-grant-dialog'

type McpPageProps = {
  overview: McpOverview
  grants: { clients: ApiGrantView[]; tokens: ApiGrantView[] }
  serverUrl: string
}

/**
 * Settings → MCP & API, Shopify-style (#147): the status, then rows for the connect guide,
 * connected apps, permissions and approvals and API tokens, each opening in place (`?open=`),
 * and a row to the activity log.
 */
export default function McpPage({ overview, grants, serverUrl }: McpPageProps) {
  // Hooks
  const copy = useCopy(mcpContent)
  const rowsCopy = useCopy(settingsRowsContent)
  const settingsCopy = useCopy(settingsContent)
  const router = useRouter()
  const [settings, setSettings] = useState<McpSettings>(overview.settings)
  const [saved, setSaved] = useState<McpSettings>(overview.settings)
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<ApiGrantView | null>(null)

  // Event handlers
  const handleSave = async () => {
    setSaving(true)
    try {
      const next = await api.apiAccess.saveSettings(settings)
      setSettings(next)
      setSaved(next)
      toast.success(copy.saved)
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.saveFailed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const store = overview.store.name
  const dirty = JSON.stringify(settings) !== JSON.stringify(saved)
  // Every app that signed in, plus tokens something has actually called with.
  const apps = [...grants.clients, ...grants.tokens.filter((t) => t.lastUsedAt)].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
  const live = apps.filter((g) => g.status === 'active').length
  const m = rowsCopy.mcp
  const rows = [
    { id: 'connect', title: m.connect, value: m.connectValue },
    { id: 'apps', title: m.apps, value: m.appsValue(live) },
    {
      id: 'permissions',
      title: m.permissions,
      value: m.permissionsValue(settings.allowChanges, settings.readCustomers),
    },
    {
      id: 'tokens',
      title: m.tokens,
      value: m.tokensValue(grants.tokens.filter((t) => t.status === 'active').length),
    },
  ]

  const value: Record<string, string> = Object.fromEntries(rows.map((row) => [row.id, row.value]))

  return (
    <div className="flex flex-col gap-4">
      <SaveBar
        open={dirty}
        message={settingsCopy.general.unsaved}
        saveLabel={copy.save}
        discardLabel={settingsCopy.general.discard}
        onSave={handleSave}
        onDiscard={() => setSettings(saved)}
        saving={saving}
      />
      <SettingsDrill
        rows={rows}
        backLabel={copy.title}
        header={{
          title: copy.title,
          subtitle: copy.subtitle(store),
          notice: (
            <McpStatusCard
              connected={live}
              lastRequestAt={overview.lastRequestAt}
              serverUrl={serverUrl}
            />
          ),
        }}
        home={
          <SettingsSectionsHome
            sections={[
              {
                id: 'mcp-connect',
                heading: m.setupHeading,
                rows: [
                  {
                    id: 'connect',
                    icon: <PlugConnect />,
                    title: m.connect,
                    hint: m.connectHint,
                    value: value.connect,
                  },
                  {
                    id: 'apps',
                    icon: <LayoutGrid />,
                    title: m.apps,
                    hint: m.appsHint,
                    value: value.apps,
                  },
                ],
              },
              {
                id: 'mcp-access',
                heading: m.accessHeading,
                rows: [
                  {
                    id: 'permissions',
                    icon: <ShieldCheck />,
                    title: m.permissions,
                    hint: m.permissionsHint,
                    value: value.permissions,
                  },
                  {
                    id: 'tokens',
                    icon: <Lock />,
                    title: m.tokens,
                    hint: m.tokensHint,
                    value: value.tokens,
                  },
                ],
              },
              {
                id: 'mcp-activity',
                heading: m.activityHeading,
                rows: [
                  {
                    id: 'activity',
                    icon: <History />,
                    title: copy.activity.heading,
                    hint: copy.activity.help,
                    value: m.activityValue,
                    href: routes.settings.mcp('activity'),
                  },
                ],
              },
            ]}
          />
        }
      >
        <SettingsDrillPanel id="connect">
          <McpConnectGuide serverUrl={serverUrl} onCreateToken={() => setCreating(true)} />
        </SettingsDrillPanel>
        <SettingsDrillPanel id="apps">
          <McpConnectedApps apps={apps} onDisconnect={setRevoking} />
        </SettingsDrillPanel>
        <SettingsDrillPanel id="permissions">
          <McpPermissionsCard settings={settings} onSettings={setSettings} />
        </SettingsDrillPanel>
        <SettingsDrillPanel id="tokens">
          <McpTokensCard
            tokens={grants.tokens}
            onCreate={() => setCreating(true)}
            onRevoke={setRevoking}
          />
        </SettingsDrillPanel>
      </SettingsDrill>

      <CreateTokenDialog open={creating} onOpenChange={setCreating} serverUrl={serverUrl} />
      <RevokeGrantDialog grant={revoking} storeName={store} onClose={() => setRevoking(null)} />
    </div>
  )
}

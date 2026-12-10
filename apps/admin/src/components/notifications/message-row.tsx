'use client'

import { Pencil, Send } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Switch } from '@commerce/ui/shadcn/switch'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import SettingsTableCell from '@/components/settings/settings-table-cell'
import SettingsTableRow from '@/components/settings/settings-table-row'
import RowActionsCell from '@/components/table/row-actions-cell'
import { emailDesignContent } from '@/data/email-design'
import { notificationsSettingsContent } from '@/data/notifications'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { MessageRowData } from './types'

type MessageRowProps = {
  message: MessageRowData
  saving: boolean
  testing: boolean
  onToggle: (on: boolean) => void
  onTest: () => void
}

/**
 * One message as a table row: name and when it goes, channels, the switch, Edit and Test. The
 * row opens the message's own page (its preview); Edit opens the block editor.
 */
export default function MessageRow({
  message: m,
  saving,
  testing,
  onToggle,
  onTest,
}: MessageRowProps) {
  // Hooks
  const copy = useCopy(notificationsSettingsContent)
  const designCopy = useCopy(emailDesignContent)

  // Render logic
  const name = copy.messages[m.id]?.name ?? m.id
  const switchId = `message-${m.id}`
  const page = routes.settings.notification(m.id)
  const badge =
    m.trigger === 'manual'
      ? copy.list.manualBadge
      : m.trigger === 'always'
        ? copy.list.alwaysBadge
        : null

  return (
    <SettingsTableRow href={page}>
      {/* Wraps, so the switch stays in view; the name is not a label for it, so clicking the
          row's text never turns a customer message off by accident. */}
      <SettingsTableCell className="whitespace-normal">
        <span className="flex flex-wrap items-center gap-2 font-semibold text-ink-strong">
          {name}
          {m.designed ? <StatusChip tone="info">{designCopy.row.customised}</StatusChip> : null}
        </span>
        <p className="text-caption font-normal text-muted-foreground">
          {copy.messages[m.id]?.when}
        </p>
      </SettingsTableCell>
      <SettingsTableCell className="text-muted-foreground">
        {m.channels.map((c) => copy.channelNames[c]).join(', ')}
      </SettingsTableCell>
      <SettingsTableCell center>
        {m.switchable ? (
          <span className="inline-flex items-center gap-2">
            <StatusChip tone={m.on ? 'success' : 'neutral'}>
              {m.on ? copy.list.on : copy.list.off}
            </StatusChip>
            <Switch
              id={switchId}
              aria-label={copy.list.switchLabel(name)}
              checked={m.on}
              disabled={saving}
              onCheckedChange={onToggle}
            />
          </span>
        ) : m.trigger === 'app' && m.appId ? (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.apps.settings(m.appId)} />}
          >
            {copy.list.openApp}
          </Button>
        ) : badge ? (
          <StatusChip>{badge}</StatusChip>
        ) : null}
      </SettingsTableCell>
      <SettingsTableCell className="w-32 p-0 last:pr-2 md:last:pr-2">
        <RowActionsCell href={page}>
          {m.designable ? (
            <Button
              size="icon"
              variant="ghost"
              aria-label={designCopy.row.edit}
              title={designCopy.row.edit}
              nativeButton={false}
              render={<Link href={routes.settings.notificationEdit(m.id)} />}
            >
              <Pencil aria-hidden="true" className="size-4" />
            </Button>
          ) : null}
          <Button
            loading={testing}
            size="icon"
            variant="ghost"
            aria-label={testing ? copy.list.sending : copy.list.sendTest}
            onClick={onTest}
            disabled={testing}
          >
            <Send aria-hidden="true" className="size-4" />
          </Button>
        </RowActionsCell>
      </SettingsTableCell>
    </SettingsTableRow>
  )
}

'use client'

import type { ResolvedAppEmbed } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { Switch } from '@commerce/ui/shadcn/switch'
import { appIcon } from '@/apps/app-icons'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { appEmbedIconName } from '@/lib/customize-app-embeds'
import { CHROME_LABEL, CHROME_META } from '@/lib/customize-chrome'
import AppEmbedField, { type AppEmbedFieldDef } from './app-embed-field'
import MoreSettings from './more-settings'

type AppEmbedRowProps = {
  embed: ResolvedAppEmbed
  onSet: (enabled: boolean, settings: Record<string, unknown>) => void
}

/**
 * One app embed in the App embeds panel (Figma 1234:163): the app's icon, the embed's name and
 * one line on what it does, and its switch. Switched on, its settings open below; advanced ones
 * fold under "Advanced".
 */
export default function AppEmbedRow({ embed: e, onSet }: AppEmbedRowProps) {
  // Hooks
  const copy = useCopy(customizeContent.appEmbeds)

  // Helpers
  const field = ([key, def]: [string, AppEmbedFieldDef]) => (
    <AppEmbedField
      key={key}
      field={def}
      value={e.props[key]}
      onChange={(value) => onSet(e.enabled, { ...e.props, [key]: value })}
    />
  )

  // Render logic
  const Icon = appIcon(appEmbedIconName(e.appId))
  const fields = Object.entries(e.embed.fields) as [string, AppEmbedFieldDef][]
  const basic = fields.filter(([, def]) => !def.metadata?.advanced)
  const advanced = fields.filter(([, def]) => def.metadata?.advanced)

  return (
    <li className="rounded-xl border border-border bg-card">
      <div className="flex items-center gap-3 p-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4"
        >
          <Icon />
        </span>
        <span className="flex min-w-0 flex-1 flex-col" title={e.appName}>
          <span className={cn(CHROME_LABEL, 'truncate text-foreground')}>{e.embed.label}</span>
          <span className={cn(CHROME_META, 'truncate')}>{e.embed.description ?? e.appName}</span>
        </span>
        <Switch
          checked={e.enabled}
          onCheckedChange={(on) => onSet(on, e.props)}
          aria-label={copy.toggle(e.embed.label)}
        />
      </div>
      {e.enabled && fields.length ? (
        <div className="flex flex-col gap-3 border-t border-border p-3">
          {basic.map(field)}
          {advanced.length ? (
            <MoreSettings label={copy.advanced}>{advanced.map(field)}</MoreSettings>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

'use client'

import type { ResolvedAppEmbed } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import AppEmbedField, { type AppEmbedFieldDef } from './app-embed-field'
import AppEmbedHead from './app-embed-head'
import MoreSettings from './more-settings'
import OpenAppLink from './open-app-link'

type AppEmbedRowProps = {
  embed: ResolvedAppEmbed
  /** Its settings are open inline (the chevron on the left). */
  expanded: boolean
  onToggleOpen: () => void
  onSet: (enabled: boolean, settings: Record<string, unknown>) => void
}

/**
 * One app embed in the App embeds panel, as Shopify lists them: chevron, the app's logo, the
 * embed's name over the app's name, and its switch. The chevron opens its settings inline on a
 * grey wash (frame 79); advanced ones fold under "Advanced", and "Open app" closes them.
 */
export default function AppEmbedRow({ embed: e, expanded, onToggleOpen, onSet }: AppEmbedRowProps) {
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
  const fields = Object.entries(e.embed.fields) as [string, AppEmbedFieldDef][]
  const basic = fields.filter(([, def]) => !def.metadata?.advanced)
  const advanced = fields.filter(([, def]) => def.metadata?.advanced)

  return (
    <li className={cn('border-b border-border last:border-b-0', expanded && 'bg-muted/40')}>
      <AppEmbedHead
        appId={e.appId}
        label={e.embed.label}
        appName={e.appName}
        expandable
        expanded={expanded}
        onToggleOpen={onToggleOpen}
        checked={e.enabled}
        switchLabel={copy.toggle(e.embed.label)}
        onCheckedChange={(on) => onSet(on, e.props)}
      />
      {expanded ? (
        <div className="flex flex-col gap-3 px-4 pt-1 pb-4">
          {e.embed.description ? (
            <p className="text-xs leading-[1.0625rem] text-muted-foreground">
              {e.embed.description}
            </p>
          ) : null}
          {basic.map(field)}
          {advanced.length ? (
            <MoreSettings label={copy.advanced}>{advanced.map(field)}</MoreSettings>
          ) : null}
          {fields.length ? null : (
            <p className="text-xs text-muted-foreground">{copy.noSettings}</p>
          )}
          <OpenAppLink href={routes.apps.page(e.appId)} />
        </div>
      ) : null}
    </li>
  )
}

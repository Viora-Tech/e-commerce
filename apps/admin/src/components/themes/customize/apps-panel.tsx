'use client'

import { appStoreUrl } from '@commerce/config/site'
import { INBOX_APP_ID } from '@commerce/core/inbox'
import { resolveAppEmbeds, type Theme } from '@commerce/core/theme'
import type { ImportedAppEmbed } from '@commerce/core/theme-import'
import { Puzzle } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { customizeInboxEmbedContent } from '@/data/customize-inbox-embed'
import { useCopy } from '@/hooks/use-copy'
import { editorAppEmbedSources } from '@/lib/customize-app-embeds'
import { CHROME_BODY, CHROME_FOCUS } from '@/lib/customize-chrome'
import { FIELD_INPUT } from '@/lib/customize-field-styles'
import AppEmbedRow from './app-embed-row'
import EmbedSaveHint from './embed-save-hint'
import ImportedAppEmbedsList from './imported-app-embeds-list'
import InboxEmbedCard from './inbox-embed-card'

type AppsPanelProps = {
  /** The apps this store has installed; only their embeds are listed. */
  installed: string[]
  theme: Theme
  onChange: (next: Theme) => void
  /** An imported Shopify theme's own app embeds, listed read-only below ours. */
  imported?: readonly ImportedAppEmbed[] | undefined
}

/** More embeds than this get a search box. */
const SEARCH_FROM = 6

/**
 * The App embeds rail panel (Shopify's "App embeds", Figma 1234:163): every site-wide widget the
 * installed apps offer, one row each (`AppEmbedRow`) with a switch; on, its settings show below. Both save into `theme.appEmbeds` with the
 * other theme settings, so they ship on Save like the rest of the theme. The Inbox app's chat
 * ("Online store chat") is listed first when Inbox is installed; its settings are the app's own
 * and save as they change (`InboxEmbedCard`).
 */
export default function AppsPanel({ installed, theme, onChange, imported = [] }: AppsPanelProps) {
  // Hooks
  const copy = useCopy(customizeContent.appEmbeds)
  const inboxCopy = useCopy(customizeInboxEmbedContent)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)

  // Event handlers
  const handleSet = (type: string, enabled: boolean, settings: Record<string, unknown>) =>
    onChange({ ...theme, appEmbeds: { ...theme.appEmbeds, [type]: { enabled, settings } } })

  // Render logic
  const embeds = resolveAppEmbeds(editorAppEmbedSources(new Set(installed)), theme.appEmbeds)
  const needle = query.trim().toLowerCase()
  const matched = embeds.filter((e) =>
    `${e.embed.label} ${e.appName}`.toLowerCase().includes(needle),
  )
  const hasInbox = installed.includes(INBOX_APP_ID)
  // Search only when the list is long enough to need it (Figma 1234:163).
  const searchable = embeds.length + (hasInbox ? 1 : 0) > SEARCH_FROM
  const inboxMatched =
    hasInbox && `${inboxCopy.label} ${inboxCopy.app}`.toLowerCase().includes(needle)

  // Early returns
  if (embeds.length === 0 && !hasInbox) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
        <span className="flex size-8 items-center justify-center rounded-lg bg-chart-2/14 text-chart-2">
          <Puzzle aria-hidden weight="regular" className="size-4" />
        </span>
        <p className="text-caption font-medium text-foreground">{copy.emptyTitle}</p>
        <p className="text-xs text-muted-foreground">{copy.emptyBody}</p>
        <a
          href={appStoreUrl()}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            'rounded-sm text-xs font-medium text-primary hover:underline',
            CHROME_FOCUS,
          )}
        >
          {copy.browse}
        </a>
        <ImportedAppEmbedsList embeds={imported} />
      </div>
    )
  }

  // Render logic
  return (
    <div className="flex flex-col gap-4 px-4 pb-4">
      <EmbedSaveHint installed={installed} theme={theme} onChange={onChange} />
      <p className={cn(CHROME_BODY, 'text-muted-foreground')}>{copy.intro}</p>
      {searchable ? (
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={copy.search}
          aria-label={copy.search}
          className={FIELD_INPUT}
        />
      ) : null}
      {matched.length === 0 && !inboxMatched ? (
        <p className="py-6 text-center text-caption font-normal text-muted-foreground">
          {copy.noMatch}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {inboxMatched ? (
            <InboxEmbedCard
              expanded={open === INBOX_APP_ID}
              onToggleOpen={() => setOpen(open === INBOX_APP_ID ? null : INBOX_APP_ID)}
            />
          ) : null}
          {matched.map((e) => (
            <AppEmbedRow
              key={e.embed.type}
              embed={e}
              onSet={(enabled, settings) => handleSet(e.embed.type, enabled, settings)}
            />
          ))}
        </ul>
      )}
      <p className="rounded-lg bg-muted p-2.5 text-xs leading-[1.0625rem] text-muted-foreground">
        {copy.hint}
      </p>
      <ImportedAppEmbedsList embeds={imported} />
    </div>
  )
}

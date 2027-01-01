'use client'

import { appStoreUrl } from '@commerce/config/site'
import { INBOX_APP_ID } from '@commerce/core/inbox'
import { resolveAppEmbeds, type Theme } from '@commerce/core/theme'
import type { ImportedAppEmbed } from '@commerce/core/theme-import'
import { Puzzle, Search } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import Link from '@/components/layout/link'
import { customizeContent } from '@/data/customize'
import { customizeInboxEmbedContent } from '@/data/customize-inbox-embed'
import { useCopy } from '@/hooks/use-copy'
import { editorAppEmbedSources } from '@/lib/customize-app-embeds'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { FIELD_INPUT } from '@/lib/customize-field-styles'
import { routes } from '@/lib/routes'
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

/**
 * The App embeds panel, Shopify's (Figma "Editor sidebars · Shopify copy", frame 5): a search
 * box, then every site-wide widget the installed apps offer, one full-width row each
 * (`AppEmbedRow`: chevron, logo, name over app name, switch; the chevron opens its settings
 * inline), then a plain line to the Apps page. Both save into `theme.appEmbeds` with the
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
            'rounded-sm text-xs font-medium text-foreground hover:underline',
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
    <div className="flex flex-col gap-3 pb-4">
      <div className="flex flex-col gap-3 px-4">
        <EmbedSaveHint installed={installed} theme={theme} onChange={onChange} />
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={copy.search}
            aria-label={copy.search}
            className={cn(FIELD_INPUT, 'pl-8')}
          />
        </div>
      </div>
      {matched.length === 0 && !inboxMatched ? (
        <p className="py-6 text-center text-caption font-normal text-muted-foreground">
          {copy.noMatch}
        </p>
      ) : (
        // One row per embed, full width with a line between, as Shopify's list (Figma "Editor
        // sidebars · Shopify copy", frame 5).
        <ul className="flex flex-col border-y border-border">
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
              expanded={open === e.embed.type}
              onToggleOpen={() => setOpen(open === e.embed.type ? null : e.embed.type)}
              onSet={(enabled, settings) => handleSet(e.embed.type, enabled, settings)}
            />
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-3 px-4">
        <p className="text-xs leading-4 text-muted-foreground">{copy.hint}</p>
        <ImportedAppEmbedsList embeds={imported} />
        <p className="text-xs leading-4 text-muted-foreground">
          {copy.findApps.before}
          <Link
            href={routes.apps.list()}
            className={cn(
              'rounded-sm text-foreground underline underline-offset-2 hover:no-underline',
              CHROME_FOCUS,
            )}
          >
            {copy.findApps.link}
          </Link>
        </p>
      </div>
    </div>
  )
}

/**
 * Home, the store picker's neighbours and the pages outside the shell that read data (the
 * checkout editor, an invitation link): the same calls their Next server pages make, as
 * React-free query options.
 */
import { homeSignals } from '@/components/home/home-signals'
import { homeContent } from '@/data/home'
import { api } from '@/lib/api-client'
import { getCopy } from '@/lib/copy-server'
import { decodeHomeRange, HOME_RANGE_COOKIE, rangeFor } from '@/lib/home-range'
import { storefrontOrigin } from '@/lib/storefront-origin'
import { queryClient } from './query-client'
import { queryKeys } from './query-keys'
import { fetchSession } from './session'
import { shellQuery } from './shell-queries'

/** One cookie's value from the browser, as `cookies().get(name)` read it on the server. */
function cookie(name: string): string | undefined {
  const pair = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : undefined
}

/**
 * Home: the dashboard's reads for the range the member last picked (a cookie), else Today.
 * `staff.me` is the guard every role passes; "no store" from it (or any read) goes to the
 * picker through the route's storeGuard.
 */
export function homeQuery() {
  const saved = decodeHomeRange(cookie(HOME_RANGE_COOKIE))
  const opening = saved?.range ?? rangeFor('today')
  const openingCompare = saved?.compare ?? 'previous'
  return {
    queryKey: [...queryKeys.home, opening, openingCompare] as const,
    queryFn: async () => {
      const [, summary, charts, shell, ai, analytics, tiles, health, cards, todos, extras, copy] =
        await Promise.all([
          api.staff.me({}),
          api.dashboard.summary(undefined),
          api.dashboard.charts({ range: 30 }),
          queryClient.ensureQueryData(shellQuery()),
          // AI is optional: any failure just hides "Ask AI".
          api.ai.status(undefined).catch(() => null),
          api.dashboard.analytics({ from: opening.from, to: opening.to, compare: openingCompare }),
          api.dashboard.tiles(undefined),
          // Needs settings.read: without it the Store health row just hides.
          api.store.health(undefined).catch(() => null),
          // Smart cards are a nice-to-have: any failure just leaves the set-up ideas.
          api.dashboard.cards(undefined).catch(() => null),
          // Which to-dos the store hid; on failure every to-do shows and "Edit to-dos" hides.
          api.dashboard.todos(undefined).catch(() => null),
          // On failure their row, chip and bars just hide.
          api.dashboard.summaryExtras(undefined).catch(() => null),
          getCopy(homeContent),
        ])
      const { fallbackName } = copy.briefing
      const name = shell.session.user.name ?? fallbackName
      const firstName = name.trim().split(/\s+/)[0] ?? fallbackName
      // Apps need their own permission: without it the set-up cards just hide.
      const apps = shell.shell?.apps ?? null
      return {
        summary,
        charts,
        analytics: { range: opening, compare: openingCompare, analytics, tiles },
        firstName,
        assistant: ai?.assistant ?? false,
        signals: apps ? homeSignals(apps, shell.shell?.testMode ?? false) : null,
        health,
        cards,
        hiddenTodos: todos?.hidden ?? null,
        extras,
      }
    },
  }
}

/** The checkout editor: the store's origin and the theme preview token (null when unreadable). */
export function checkoutEditorQuery() {
  return {
    queryKey: queryKeys.checkoutEditor,
    queryFn: async () => {
      const [theme, origin] = await Promise.all([
        api.store.getTheme(undefined).catch(() => null),
        storefrontOrigin(),
      ])
      return theme ? { previewToken: theme.previewToken, origin } : null
    },
  }
}

/** An invitation link: what it invites to, and who is signed in on this browser. */
export function invitationQuery(id: string) {
  return {
    queryKey: queryKeys.invitation(id),
    queryFn: async () => {
      const [preview, session] = await Promise.all([
        api.invitations.preview({ id }),
        fetchSession(),
      ])
      return { preview, signedInEmail: session?.user.email ?? null }
    },
  }
}

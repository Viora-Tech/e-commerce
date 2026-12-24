import { AiIcon, Bell, ExternalLink, Moon, PanelLeftIcon, Search, Sun } from '@commerce/ui/icons'
import { createSignal } from 'solid-js'
import { navigationContent } from '@/data/navigation'
import { useCopy } from '~/lib/copy'
import { Button, ButtonLink } from '~/ui/button'
import UserMenu from './user-menu'

/* Round top-bar buttons (apps/admin components/layout/top-bar.tsx ICON_BUTTON). */
const ICON_BUTTON =
  'flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground shadow-lift transition-colors duration-150 ease-out hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96] [&_svg]:size-4'

const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/**
 * Search, Ask AI, notifications, theme and account on the shell colour above the panel. Search
 * and Ask AI open today's admin for now (the palette and the assistant are not ported).
 */
export default function TopBar(props: {
  user: { name: string; email: string; image: string | null }
  storefrontUrl: string
  onToggleSidebar: () => void
}) {
  const copy = useCopy(navigationContent)
  const [dark, setDark] = createSignal(document.documentElement.classList.contains('dark'))
  const toggleTheme = () => {
    const next = !dark()
    setDark(next)
    document.documentElement.classList.toggle('dark', next)
    localStorage.setItem('theme', next ? 'dark' : 'light')
  }
  return (
    <header class="relative z-20 flex h-14 shrink-0 items-center gap-2 bg-sidebar px-3 md:pr-2 md:pl-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label={copy.togglePanel}
        title={copy.togglePanel}
        onClick={props.onToggleSidebar}
        class="size-9 rounded-sm text-muted-foreground hover:text-foreground [&_svg]:size-4.5!"
      >
        <PanelLeftIcon />
      </Button>
      <a
        href="http://localhost:3200/orders"
        aria-label={copy.search.field}
        class="@container flex h-9 w-full max-w-80 min-w-0 items-center gap-2 rounded-sm border border-input bg-input-surface pr-1.5 pl-3 text-left shadow-input transition-colors duration-150 ease-out hover:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Search class="size-4 shrink-0 text-muted-foreground" />
        <span class="min-w-0 flex-1 truncate text-body text-muted-foreground">
          {copy.search.lead} {copy.search.examples[0]}
        </span>
        <kbd class="pointer-events-none hidden h-5 items-center rounded-sm bg-muted px-1 font-sans text-xs font-medium text-muted-foreground select-none @min-[14rem]:inline-flex">
          {copy.search.shortcut}
        </kbd>
      </a>
      <Button size="sm" aria-label={copy.search.askAi} class="shrink-0 max-sm:size-9 max-sm:px-0">
        <AiIcon />
        <span class="max-sm:hidden">{copy.search.askAi}</span>
      </Button>
      <div class="ml-auto flex items-center gap-2">
        <ButtonLink
          variant="outline"
          size="sm"
          class="hidden md:inline-flex"
          href={props.storefrontUrl}
          target="_blank"
          rel="noreferrer"
          title={copy.tips.viewStore(hostOf(props.storefrontUrl))}
        >
          <ExternalLink />
          {copy.viewStore}
        </ButtonLink>
        <button type="button" class={ICON_BUTTON} aria-label="Notifications">
          <Bell />
        </button>
        <button type="button" class={ICON_BUTTON} aria-label={copy.toggleTheme} onClick={toggleTheme}>
          {dark() ? <Moon /> : <Sun />}
        </button>
        <UserMenu
          user={props.user}
          variant="topbar"
          triggerClass="flex size-9 shrink-0 items-center justify-center rounded-full transition-shadow duration-150 ease-out hover:ring-2 hover:ring-foreground hover:ring-offset-1 hover:ring-offset-sidebar focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
    </header>
  )
}

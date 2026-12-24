import { ChevronsUpDown, LogOut, Settings } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Show } from 'solid-js'
import { navigationContent } from '@/data/navigation'
import { initials } from '@/lib/initials'
import { routes } from '@/lib/routes'
import { SIDEBAR_CONTROL, SIDEBAR_LABEL } from '@/lib/sidebar-motion'
import { auth } from '~/lib/auth'
import { useCopy } from '~/lib/copy'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '~/ui/dropdown-menu'

type User = { name: string; email: string; image: string | null }

/** A member's photo or initials disc (apps/admin components/account/member-avatar.tsx). */
export function MemberAvatar(props: { user: User; class?: string; fallbackClass?: string }) {
  return (
    <span class={cn('relative flex shrink-0 overflow-hidden rounded-full', props.class)}>
      <Show
        when={props.user.image}
        fallback={
          <span class={cn('flex size-full items-center justify-center rounded-full font-semibold', props.fallbackClass)}>
            {initials(props.user.name, props.user.email)}
          </span>
        }
      >
        {(src) => <img src={src()} alt="" class="aspect-square size-full object-cover" />}
      </Show>
    </span>
  )
}

/** The member's menu: who is signed in, Settings and Log out (the sidebar row or the top bar disc). */
export default function UserMenu(props: { user: User; variant: 'sidebar' | 'topbar'; triggerClass: string }) {
  const copy = useCopy(navigationContent)
  const signOut = async () => {
    await auth.signOut().catch(() => undefined)
    window.location.assign('/login')
  }
  return (
    <DropdownMenu placement={props.variant === 'sidebar' ? 'right-end' : 'bottom-end'}>
      <DropdownMenuTrigger aria-label={copy.account} class={props.triggerClass}>
        <Show
          when={props.variant === 'sidebar'}
          fallback={<MemberAvatar user={props.user} class="size-9" fallbackClass="bg-primary text-caption font-normal text-primary-foreground" />}
        >
          <MemberAvatar user={props.user} class="size-8" fallbackClass="bg-primary text-caption font-normal text-primary-foreground" />
          <span class={cn('flex min-w-0 flex-1 flex-col', SIDEBAR_LABEL)}>
            <span class="truncate text-body font-medium text-sidebar-foreground">{props.user.name}</span>
            <span class="truncate text-period text-muted-foreground">{props.user.email}</span>
          </span>
          <ChevronsUpDown class={cn('size-4 shrink-0 text-muted-foreground', SIDEBAR_CONTROL)} />
        </Show>
      </DropdownMenuTrigger>
      <DropdownMenuContent class={props.variant === 'topbar' ? 'w-65' : 'w-60'}>
        <DropdownMenuGroup>
          <DropdownMenuLabel class="flex items-center gap-2.5 leading-tight">
            <span class="grid min-w-0">
              <span class="truncate font-semibold text-foreground">{props.user.name}</span>
              <span class="truncate text-period font-normal text-muted-foreground">{props.user.email}</span>
            </span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLinkItem href={`http://localhost:3200${routes.settings.home()}`}>
          <Settings />
          {copy.menu.settings}
        </DropdownMenuLinkItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={signOut}>
          <LogOut />
          {copy.signOut}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

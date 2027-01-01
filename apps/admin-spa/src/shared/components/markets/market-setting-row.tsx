import { ArrowRight, ChevronRight, CirclePlus, type IconComponent, Store } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import Link from '@/components/layout/link'

/** One setting on a market page: its value here, whether the market changes it, what opens it. */
export type MarketSetting = {
  key: string
  icon: IconComponent
  label: string
  value: string
  customized: boolean
  /** A line under the value: a problem to fix (`error`) or a hint. */
  note?: string | undefined
  noteTone?: 'error' | 'muted'
  /** Opens this setting's editor (a market dialog part). */
  onOpen?: (() => void) | undefined
  /** Or the admin page that owns it. Neither: shown, not clickable. */
  href?: string | undefined
  /** The same for every market (Online Store, Checkout): no ⊕ to customize it, as on Shopify. */
  fixed?: boolean
  /** Shopify's small menu under the ⊕ ("Create catalog", "Add shipping option"). */
  menu?: MarketSettingMenuItem[] | undefined
}

export type MarketSettingMenuItem = {
  key: string
  label: string
  icon?: IconComponent | undefined
  href?: string | undefined
  onSelect?: (() => void) | undefined
}

type MarketSettingRowProps = {
  setting: MarketSetting
  /** "Customize currency" (inherited) or "Change currency" (customized): the row's name. */
  actionLabel: string
}

const ROW =
  'flex w-full min-w-0 items-center gap-3 rounded-md px-3 py-2 text-left text-body transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none'

/**
 * A row of Shopify's market page: icon and name, then the value. An inherited row reads
 * "store → value" with a circled plus to customize it (also when another page owns it, except the
 * fixed Online Store and Checkout rows); a customized row shows its own value and a chevron.
 */
export default function MarketSettingRow({ setting: s, actionLabel }: MarketSettingRowProps) {
  // Render logic
  const Icon = s.icon
  const trailing =
    !s.onOpen && !s.href && !s.menu ? null : s.customized ? (
      s.onOpen ? (
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      ) : null
    ) : s.fixed ? null : (
      <CirclePlus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    )
  const body = (
    <>
      <span className="flex w-52 shrink-0 items-center gap-2 font-medium text-ink-strong">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{s.label}</span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          {s.customized ? null : (
            <>
              <Store aria-hidden="true" className="size-4 shrink-0" />
              <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" />
            </>
          )}
          <span className="truncate text-ink-strong">{s.value}</span>
        </span>
        {s.note ? (
          <span
            className={cn(
              'text-caption',
              s.noteTone === 'error' ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {s.note}
          </span>
        ) : null}
      </span>
      {trailing}
    </>
  )

  return (
    <li>
      {s.menu && !s.customized ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<button type="button" className={ROW} aria-label={actionLabel} />}
          >
            {body}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            {s.menu.map((m) => {
              const ItemIcon = m.icon ?? CirclePlus
              return (
                <DropdownMenuItem
                  key={m.key}
                  onClick={m.onSelect}
                  render={m.href ? <Link href={m.href} /> : undefined}
                >
                  <ItemIcon aria-hidden="true" />
                  {m.label}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : s.onOpen ? (
        <button type="button" className={ROW} aria-label={actionLabel} onClick={s.onOpen}>
          {body}
        </button>
      ) : s.href ? (
        <Link href={s.href} className={ROW} aria-label={actionLabel}>
          {body}
        </Link>
      ) : (
        <div className="flex min-w-0 items-center gap-3 px-3 py-2 text-body">{body}</div>
      )}
    </li>
  )
}

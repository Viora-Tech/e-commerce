import { ArrowRight, ChevronRight, CirclePlus, type IconComponent, Store } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import Link from 'next/link'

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
}

type MarketSettingRowProps = {
  setting: MarketSetting
  /** "Customize currency" (inherited) or "Change currency" (customized): the row's name. */
  actionLabel: string
}

const ROW =
  'flex w-full min-w-0 items-center gap-3 rounded-md px-3 py-2.5 text-left text-body transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none'

/**
 * A row of Shopify's market page: icon and name, then the value. An inherited row reads
 * "store → value" with a circled plus to customize it; a customized row shows its own value and a
 * chevron. Rows another page owns link there without a trailing icon.
 */
export default function MarketSettingRow({ setting: s, actionLabel }: MarketSettingRowProps) {
  // Render logic
  const Icon = s.icon
  const trailing = s.onOpen ? (
    s.customized ? (
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    ) : (
      <CirclePlus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    )
  ) : null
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
      {s.onOpen ? (
        <button type="button" className={ROW} aria-label={actionLabel} onClick={s.onOpen}>
          {body}
        </button>
      ) : s.href ? (
        <Link href={s.href} className={ROW} aria-label={actionLabel}>
          {body}
        </Link>
      ) : (
        <div className="flex min-w-0 items-center gap-3 px-3 py-2.5 text-body">{body}</div>
      )}
    </li>
  )
}

import { ChevronRight } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import StatusChip from '@/components/layout/status-chip'
import { TEMPLATE_TONE } from './whatsapp-state'

type AutomationRowProps = {
  name: string
  /** When it goes out, in a line. */
  when: string
  on: boolean
  onLabel: string
  offLabel: string
  /** Meta's review status of its template, in words, and its key. */
  status: { key: string; label: string } | null
  selected: boolean
  onSelect: () => void
}

/**
 * One automation on Apps → WhatsApp → Automations (CK's automation list): its name and trigger,
 * on or off, its template's review status; pressing it shows its message on the phone.
 */
export default function AutomationRow({
  name,
  when,
  on,
  onLabel,
  offLabel,
  status,
  selected,
  onSelect,
}: AutomationRowProps) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          'flex w-full items-center gap-3 border-hairline border-t px-4 py-3 text-left transition-colors hover:bg-muted/50',
          selected && 'bg-muted/60',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'size-2 shrink-0 rounded-full',
            on ? 'bg-success' : 'bg-muted-foreground/40',
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-body font-medium text-ink-strong">{name}</span>
          <span className="line-clamp-2 text-caption text-muted-foreground">{when}</span>
        </span>
        {status ? (
          <StatusChip tone={TEMPLATE_TONE[status.key] ?? 'neutral'}>{status.label}</StatusChip>
        ) : null}
        <StatusChip tone={on ? 'success' : 'neutral'}>{on ? onLabel : offLabel}</StatusChip>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  )
}

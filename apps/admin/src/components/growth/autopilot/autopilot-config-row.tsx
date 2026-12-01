import type { IconComponent } from '@commerce/ui/icons'
import type { ReactNode } from 'react'

type AutopilotConfigRowProps = {
  icon: IconComponent
  label: string
  /** The value pill (or switch) on the right. */
  children: ReactNode
}

/** The grey value pill on a Configuration row, shared by the editable and read-only rows. */
const PILL =
  'inline-flex min-h-7 max-w-44 items-center gap-1 rounded-lg bg-muted px-2.5 py-1 text-right text-caption font-medium text-foreground'

/** One of Shopify's Configuration rows: an icon and label on the left, the value on the right. */
export default function AutopilotConfigRow({
  icon: Icon,
  label,
  children,
}: AutopilotConfigRowProps) {
  // Render logic
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-2 text-body text-foreground">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {label}
      </span>
      {typeof children === 'string' ? <span className={PILL}>{children}</span> : children}
    </div>
  )
}

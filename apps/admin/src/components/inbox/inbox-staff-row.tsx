import { ChevronRight, type IconComponent } from '@commerce/ui/icons'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'

type InboxStaffRowProps = {
  icon: IconComponent
  label: string
  href: string
  /** Its state on the right: a badge or a count. */
  children: ReactNode
}

/** One row of Shopify Inbox's Staff card: icon, name, its state and a chevron; all one link. */
export default function InboxStaffRow({ icon: Icon, label, href, children }: InboxStaffRowProps) {
  return (
    <li>
      <Link
        href={href}
        className="flex items-center gap-3 px-4 py-3 transition-colors duration-150 hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none"
      >
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex-1 text-body text-foreground">{label}</span>
        {children}
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  )
}

'use client'

import type { ReactNode } from 'react'
import PaymentsSection from '@/components/payments/payments-section'
import { useDrillNav } from './settings-drill'
import SettingsLinkRow from './settings-link-row'

export type SectionsHomeRow = {
  id: string
  title: ReactNode
  /** The quiet line under the title (what the setting is for). */
  hint?: ReactNode
  /** The current value on the right ("Cheapest", "Up to 2 parcels"). */
  value?: ReactNode
  /** An icon for Shopify's square tile before the title. */
  icon?: ReactNode
  /** Goes to another page; without it the row opens the drill detail of its `id`. */
  href?: string
  /** Not built yet: a plain line with its value, not a row that opens. */
  disabled?: boolean
}

export type SectionsHomeSection = {
  id: string
  heading: string
  description?: string
  /** A button beside the heading. */
  action?: ReactNode
  rows: SectionsHomeRow[]
}

type SettingsSectionsHomeProps = {
  sections: SectionsHomeSection[]
}

/** The square icon tile Shopify puts before a row. */
const tile = (icon: ReactNode) => (
  <span
    aria-hidden="true"
    className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4"
  >
    {icon}
  </span>
)

/**
 * A settings page's first screen in Shopify's settings look (owner, 1 Dec 2026): each section is
 * a heading over its own card of rows (title, quiet line, value, ›). Pass it as a
 * `SettingsDrill`'s `home`; a row opens its detail in place unless it has an `href`.
 */
export default function SettingsSectionsHome({ sections }: SettingsSectionsHomeProps) {
  // Hooks
  const open = useDrillNav()

  return (
    <div className="flex flex-col gap-6">
      {sections.map((s) => (
        <PaymentsSection
          key={s.id}
          id={s.id}
          heading={s.heading}
          description={s.description}
          action={s.action}
        >
          {s.rows.map((r) => (
            <li key={r.id}>
              <SettingsLinkRow
                href={r.href}
                onClick={r.href || r.disabled ? undefined : () => open(r.id)}
                leading={r.icon ? tile(r.icon) : undefined}
                title={r.title}
                description={r.hint}
                value={r.value}
              />
            </li>
          ))}
        </PaymentsSection>
      ))}
    </div>
  )
}

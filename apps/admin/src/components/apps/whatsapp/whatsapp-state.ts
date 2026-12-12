/**
 * Apps → WhatsApp, the shared reads: the setup and templates answers' types, step 3's state from
 * Meta's template statuses, and the automations list (CK: WhatsApp Marketing & Chat's groups:
 * cart recovery, order alerts, cash on delivery, then the rest) built from them.
 */
import type { ChipTone } from '@/components/status/tone'
import type { api } from '@/lib/api-client'

export type Setup = Awaited<ReturnType<typeof api.platformApps.whatsappSetup>>
export type Templates = Awaited<ReturnType<typeof api.platformApps.whatsappTemplates>>
export type Template = Templates['templates'][number]

/** Chip tone of each Meta review status. */
export const TEMPLATE_TONE: Record<string, ChipTone> = {
  approved: 'success',
  pending: 'attention',
  rejected: 'danger',
  not_submitted: 'neutral',
}

export type TemplatesStep = 'done' | 'pending' | 'rejected' | 'todo' | 'unknown'

/** Step 3 from Meta's statuses of the three order templates. */
export function templatesStep(setup: Setup, templates: Templates | null): TemplatesStep {
  if (!templates?.statusKnown) return setup.access === 'live' ? 'todo' : 'unknown'
  const states = setup.required.map(
    (id) => templates.templates.find((t) => t.id === id)?.status ?? 'not_submitted',
  )
  if (states.every((s) => s === 'approved')) return 'done'
  if (states.includes('rejected')) return 'rejected'
  if (states.every((s) => s === 'approved' || s === 'pending')) return 'pending'
  return 'todo'
}

/** All three setup steps are done: Home hides the checklist. */
export function setupComplete(setup: Setup, templates: Templates | null): boolean {
  return Boolean(setup.number) && setup.connected && templatesStep(setup, templates) === 'done'
}

export type AutomationGroup = 'recovery' | 'orders' | 'cod' | 'more'

export type Automation = {
  id: string
  group: AutomationGroup
  /** Switched on in Settings → Notifications (cart recovery is always available to send). */
  on: boolean
  template: Template | null
}

const GROUP_OF: Record<string, AutomationGroup> = {
  checkout_recovery: 'recovery',
  order_placed: 'orders',
  order_shipped: 'orders',
  out_for_delivery: 'orders',
  delivered: 'orders',
  cod_confirm: 'cod',
}

const ORDER: readonly string[] = Object.keys(GROUP_OF)

/** Messages that are not automations (sign-in codes, staff alerts): left off the list. */
const NOT_AUTOMATIONS = new Set(['login_code', 'staff_new_order', 'staff_daily_summary'])

/**
 * Every WhatsApp message as an automation: its group, whether it is switched on and its
 * template (name, status, sample text). The four headline groups come first in a fixed order.
 */
export function automationsOf(setup: Setup, templates: Templates | null): Automation[] {
  const list = (templates?.templates ?? []).filter((t) => !NOT_AUTOMATIONS.has(t.id))
  const rank = (id: string) => {
    const i = ORDER.indexOf(id)
    return i < 0 ? ORDER.length : i
  }
  return [...list]
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((t) => ({
      id: t.id,
      group: GROUP_OF[t.id] ?? 'more',
      on: !setup.automations.off.includes(t.id),
      template: t,
    }))
}

export const AUTOMATION_GROUPS: readonly AutomationGroup[] = ['recovery', 'orders', 'cod', 'more']

/** "12%" of a whole, rounded; 0 when there is nothing to compare with. */
export function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0
}

/** Percent change against the period before; null when there was nothing before. */
export function changeOf(now: number, before: number): number | null {
  if (before === 0) return now === 0 ? 0 : null
  return Math.round(((now - before) / before) * 100)
}

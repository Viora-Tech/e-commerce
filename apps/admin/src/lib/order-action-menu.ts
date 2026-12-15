import {
  AppWindow,
  Archive,
  ArrowLeftRight,
  Bell,
  CancelCircle,
  CircleCheck,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileEdit,
  FileText,
  Globe,
  type IconComponent,
  LinkIcon,
  MapPinLineIcon,
  Package,
  PackageCheck,
  PackageX,
  Pause,
  Pencil,
  Printer,
  RefreshCw,
  RotateCcw,
  Send,
  Tag,
  Trash2,
  Truck,
  Undo,
  Users,
} from '@commerce/ui/icons'
import type { ActionItem } from '@/components/layout/action-menu'

/**
 * The one list of order actions (owner, 29 Nov 2026): the orders list row ⋯, the order page's
 * More actions and the list's bulk More actions / Mark as all render from it, so an action has
 * the same icon, words and place everywhere. Groups run in a fixed order with a rule and a
 * small label (Open, Ship, Payment, Organise, Apps) over each; Cancel order sits last on its
 * own, unlabelled. An action that does not apply is left out, never moved.
 */
/**
 * The order menus' panel (owner, 29 Nov 2026): one width for all three, at most 20rem tall (or
 * the room on screen) with a smooth scroll inside. Used with ActionMenu `compact`.
 */
export const ORDER_MENU_CLASS =
  'w-60 max-h-[min(20rem,var(--available-height))] overscroll-contain scroll-smooth rounded-xl p-1.5 shadow-lg'

const ORDER_ACTION_GROUPS = ['open', 'ship', 'payment', 'organise', 'danger'] as const
type OrderActionGroup = (typeof ORDER_ACTION_GROUPS)[number]

type OrderActionDef = { group: OrderActionGroup; icon: IconComponent; danger?: true }

/** Key order is menu order inside each group. */
const ORDER_ACTIONS = {
  // 1. Open
  open: { group: 'open', icon: AppWindow },
  openNewTab: { group: 'open', icon: ExternalLink },
  sameCustomer: { group: 'open', icon: Users },
  viewStatusPage: { group: 'open', icon: Globe },
  copyNumber: { group: 'open', icon: Copy },
  // A shopper's checkout draft (its page's More actions): the signed pay link.
  copyPayLink: { group: 'open', icon: Copy },
  // 2. Ship
  createShipment: { group: 'ship', icon: Truck },
  markFulfilled: { group: 'ship', icon: PackageCheck },
  markDelivered: { group: 'ship', icon: Package },
  hold: { group: 'ship', icon: Pause },
  // The courier label of a live booking, opened as the shipment card's Print label does.
  printLabel: { group: 'ship', icon: Printer },
  printPackingSlip: { group: 'ship', icon: Printer },
  printPickList: { group: 'ship', icon: Printer },
  printInvoices: { group: 'ship', icon: Printer },
  markNotShipped: { group: 'ship', icon: RotateCcw },
  addTracking: { group: 'ship', icon: MapPinLineIcon },
  markNotDelivered: { group: 'ship', icon: RotateCcw },
  // Red like Cancel order, but kept in Ship beside the other courier actions (owner, 12 Dec 2026).
  cancelShipment: { group: 'ship', icon: PackageX, danger: true },
  // After pickup, in Cancel shipment's place, for a courier that takes an RTO over its API.
  returnToSender: { group: 'ship', icon: Undo, danger: true },
  // 3. Payment
  markPaid: { group: 'payment', icon: CircleCheck },
  sendOrderLink: { group: 'payment', icon: LinkIcon },
  // The order's confirmation again, past the one-per-message rule (12 Dec 2026).
  resendConfirmation: { group: 'payment', icon: RefreshCw },
  sendReminder: { group: 'payment', icon: Bell },
  askPayOnline: { group: 'payment', icon: CreditCard },
  requestBalance: { group: 'payment', icon: Send },
  viewInvoices: { group: 'payment', icon: FileText },
  convertDraft: { group: 'payment', icon: CircleCheck },
  // 4. Organise
  editDraft: { group: 'organise', icon: Pencil },
  addTags: { group: 'organise', icon: Tag },
  removeTags: { group: 'organise', icon: Tag },
  duplicate: { group: 'organise', icon: FileEdit },
  // The link to the faulty order this one replaces (owner, 15 Dec 2026). Removing it is red.
  markReplacement: { group: 'organise', icon: ArrowLeftRight },
  editReplacement: { group: 'organise', icon: ArrowLeftRight },
  removeReplacement: { group: 'organise', icon: CancelCircle, danger: true },
  archive: { group: 'organise', icon: Archive },
  unarchive: { group: 'organise', icon: Undo },
  restore: { group: 'organise', icon: RotateCcw },
  export: { group: 'organise', icon: Download },
  // 5. Danger: always last, red. (A red action may also sit in its own group: Cancel shipment.)
  cancel: { group: 'danger', icon: CancelCircle, danger: true },
  // Only on a cancelled, archived or test order (owner, 12 Dec 2026); owner-only.
  deleteOrder: { group: 'danger', icon: Trash2, danger: true },
  deleteDraft: { group: 'danger', icon: Trash2, danger: true },
} as const satisfies Record<string, OrderActionDef>

export type OrderActionId = keyof typeof ORDER_ACTIONS

/** An action's icon, for a menu outside these lists that offers the same action (same place). */
export const orderActionIcon = (id: OrderActionId): IconComponent => ORDER_ACTIONS[id].icon

/** What a menu passes for one action; the label comes from `data/order-actions-menu.ts`. */
type OrderActionEntry = Pick<
  ActionItem,
  'href' | 'newTab' | 'onSelect' | 'disabled' | 'description' | 'id'
> & {
  /** A context's own wording, e.g. "Print 3 invoices" or the short "Paid" under Mark as. */
  label?: string | undefined
}

/** The labelled groups; "danger" (Cancel order) has no label. */
export type OrderActionGroupLabels = Readonly<Record<Exclude<OrderActionGroup, 'danger'>, string>>

type BuildOptions = {
  /** The small label over each group (owner, 29 Nov 2026: "why is there no segregation?"). */
  groupLabels?: OrderActionGroupLabels | undefined
  /** Installed apps' (and automations') actions: shown after Organise, before Cancel. */
  apps?: readonly ActionItem[] | undefined
  /** The heading over the apps' actions ("Apps"); without it the apps only get a rule. */
  appsHeading?: string | undefined
}

/**
 * Builds a menu's items from the actions that apply here. An entry left undefined (or `false`)
 * is an action this menu does not offer for this order; the rest keep the fixed order.
 */
export function orderActionItems(
  labels: Readonly<Record<OrderActionId, string>>,
  entries: Partial<Record<OrderActionId, OrderActionEntry | false | '' | 0 | null | undefined>>,
  { apps = [], appsHeading, groupLabels }: BuildOptions = {},
): ActionItem[] {
  const out: ActionItem[] = []
  for (const group of ORDER_ACTION_GROUPS) {
    if (group === 'danger') out.push(...appItems(apps, appsHeading, out.length > 0))
    let first = true
    for (const id of Object.keys(ORDER_ACTIONS) as OrderActionId[]) {
      const def: OrderActionDef = ORDER_ACTIONS[id]
      const entry = entries[id]
      if (def.group !== group || !entry) continue
      const { label, ...rest } = entry
      out.push({
        id,
        ...rest,
        label: label ?? labels[id],
        icon: def.icon,
        destructive: def.danger,
        separatorBefore: first && out.length > 0,
        heading: first && group !== 'danger' ? groupLabels?.[group] : undefined,
      })
      first = false
    }
  }
  return out
}

function appItems(
  apps: readonly ActionItem[],
  heading: string | undefined,
  after: boolean,
): ActionItem[] {
  return apps
    .filter((item) => !item.hidden)
    .map((item, i) =>
      i === 0 ? { ...item, heading: heading ?? item.heading, separatorBefore: after } : item,
    )
}

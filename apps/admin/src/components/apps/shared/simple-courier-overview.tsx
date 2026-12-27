'use client'

/**
 * SOURCE OF TRUTH KEYWORDS: SimpleCourierOverview
 * WHAT:  the Overview (`/apps/<courier>`) of a courier that needs nothing of its own: the shared
 *        CourierOverviewPage (Delhivery's layout) with Connection rows read from the fields its
 *        Connect page saves, and the tracking webhook card when it has one.
 * WHY:   every delivery app looks the same (owner, 26 Dec 2026); before, six couriers used the
 *        older generic Overview.
 * WHERE: components/apps/{shiprocket,xpressbees,ekart,shadowfax,bluedart,dtdc}/overview-page.tsx.
 */

import { courierOverviewWords } from '@/data/courier-overview-words'
import { useCopy } from '@/hooks/use-copy'
import CourierOverviewPage from './courier-overview-page'
import CourierWebhookCard from './courier-webhook-card'
import type { FieldValues } from './provider-settings'

type WebhookCopy = { webhookUrlLabel: string; webhookWhere: string; webhookUrlHelp: string }

type SimpleCourierOverviewProps = {
  provider: string
  name: string
  rechargeUrl: string
  /** The saved field shown as Account (an email or user name); left out when there is none. */
  accountKey?: string
  /** The saved pickup field (a nickname, warehouse or area code); left out when there is none. */
  pickupKey?: string
  /** The webhook card's words; left out for a courier that sends no tracking webhook. */
  webhook?: WebhookCopy
}

const text = (saved: FieldValues | null, key: string | undefined) =>
  key ? (saved?.[key]?.trim() ?? '') : ''

export default function SimpleCourierOverview({
  provider,
  name,
  rechargeUrl,
  accountKey,
  pickupKey,
  webhook,
}: SimpleCourierOverviewProps) {
  // Hooks
  const copy = useCopy(courierOverviewWords(name, { rechargeUrl }))

  // Helpers
  const connectionRows = (saved: FieldValues | null, tested: boolean) => {
    const c = copy.connection
    const rows = []
    if (accountKey) rows.push({ label: c.account, value: text(saved, accountKey) || c.unknown })
    rows.push({ label: c.credentials, value: saved ? (tested ? c.works : c.saved) : c.unknown })
    if (pickupKey) rows.push({ label: c.pickup, value: text(saved, pickupKey) || c.unknown })
    rows.push({ label: c.origin, value: text(saved, 'originPincode') || c.unknown })
    rows.push({
      label: c.tracking,
      value: webhook && text(saved, 'webhookSecret') ? c.webhookOn : c.polled,
    })
    return rows
  }

  return (
    <CourierOverviewPage
      provider={provider}
      copy={copy}
      connectionRows={connectionRows}
      sideExtra={
        webhook ? (
          <CourierWebhookCard
            providerId={provider}
            title={webhook.webhookUrlLabel}
            where={webhook.webhookWhere}
            help={webhook.webhookUrlHelp}
          />
        ) : undefined
      }
    />
  )
}

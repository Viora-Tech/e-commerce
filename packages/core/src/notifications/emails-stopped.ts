/** SOURCE OF TRUTH: "customer emails stopped" watch — WHAT: an hourly per-store check (worker `emails-stopped`): two or more orders placed in the last 6 hours and not one customer message attempted for any order in that window means the store's notifications are broken; the owners get a platform email and the admin bell shows it, at most once per 12 hours per store, recorded as an `emails_stopped_alert` row in `notification` / WHY: a store whose order emails silently stop (wrong sender, a template error, a queue down) only hears about it from shoppers days later (owner, 12 Dec 2026) */
import { siteConfig } from '@commerce/config/site'
import { type Db, notification, order, type StoreTx, withStore } from '@commerce/db'
import { and, eq, gte, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import type { PlatformCodeSender } from '../accounts/deliver-code'
import { ownerEmails } from '../automations/engine/owner-alerts'
import { escapeHtml } from '../marketing/email'
import { getPlatformEmail } from '../sender-email/platform'

import {
  EMAILS_STOPPED_REPEAT_MS,
  EMAILS_STOPPED_TEMPLATE,
  EMAILS_STOPPED_WINDOW_MS,
} from './emails-stopped-alert'

export {
  EMAILS_STOPPED_REPEAT_MS,
  EMAILS_STOPPED_TEMPLATE,
  EMAILS_STOPPED_WINDOW_MS,
  emailsStoppedAlertShowing,
} from './emails-stopped-alert'

/** Fewer orders than this in the window prove nothing (one order may simply have no email). */
const MIN_ORDERS = 2

export type EmailsStoppedFacts = {
  /** Real orders placed in the window (no drafts, test orders or imports). */
  orders: number
  /** Customer messages attempted for any order in the window, whatever their status. */
  attempts: number
  /** The owners were already told within the repeat window. */
  alertedRecently: boolean
}

/** The rule: enough orders, no message attempted, and not told yet. */
export const emailsStopped = (f: EmailsStoppedFacts): boolean =>
  f.orders >= MIN_ORDERS && f.attempts === 0 && !f.alertedRecently

/** What the watch reads for one store, inside its RLS transaction. */
export async function emailsStoppedFacts(tx: StoreTx, now: Date): Promise<EmailsStoppedFacts> {
  const since = new Date(now.getTime() - EMAILS_STOPPED_WINDOW_MS)
  const repeatSince = new Date(now.getTime() - EMAILS_STOPPED_REPEAT_MS)
  const [[orders], [attempts], [alerted]] = await Promise.all([
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(order)
      .where(
        and(
          gte(order.placedAt, since),
          ne(order.status, 'draft'),
          eq(order.isTest, false),
          isNull(order.importedFrom),
        ),
      ),
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(notification)
      .where(and(isNotNull(notification.orderId), gte(notification.createdAt, since))),
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(notification)
      .where(
        and(
          eq(notification.template, EMAILS_STOPPED_TEMPLATE),
          gte(notification.createdAt, repeatSince),
        ),
      ),
  ])
  return {
    orders: orders?.n ?? 0,
    attempts: attempts?.n ?? 0,
    alertedRecently: (alerted?.n ?? 0) > 0,
  }
}

function alertMessage(orders: number, adminUrl: string): { subject: string; text: string } {
  const link = `${adminUrl.replace(/\/$/, '')}/settings/notifications`
  return {
    subject: 'Your store has stopped sending order emails',
    text: `${orders} orders were placed on your store in the last 6 hours, and not one order email or message was sent for any of them. Your customers may not be getting their order confirmations.\n\nCheck your sender email and messages here: ${link}\n\n${siteConfig.brand.name}`,
  }
}

export type EmailsStoppedDeps = {
  /** Admin origin for the link in the email (`ADMIN_URL`). */
  adminUrl: string
  now?: Date | undefined
  /** Test seam; the apps use the platform account (`getPlatformEmail`). */
  platform?: PlatformCodeSender | undefined
}

export type EmailsStoppedResult =
  | { alerted: false; facts: EmailsStoppedFacts }
  | { alerted: true; facts: EmailsStoppedFacts; emailed: number }

/**
 * Check one store and, when its messages stopped, email the owners through the platform account
 * (never the store's own channel, which may be the broken part) and record one
 * `emails_stopped_alert` row per owner (one `skipped` row when nobody could be emailed), which
 * both dedupes the next 12 hours and lights the bell. The caller logs to Sentry.
 */
export async function checkEmailsStopped(
  db: Db,
  storeId: string,
  deps: EmailsStoppedDeps,
): Promise<EmailsStoppedResult> {
  const now = deps.now ?? new Date()
  return withStore(db, storeId, async (tx) => {
    const facts = await emailsStoppedFacts(tx, now)
    if (!emailsStopped(facts)) return { alerted: false, facts }
    const { subject, text } = alertMessage(facts.orders, deps.adminUrl)
    const html = `<div style="white-space:pre-wrap;font-family:sans-serif">${escapeHtml(text)}</div>`
    const transport = (deps.platform ?? getPlatformEmail()).transport
    const channel = transport?.channel(
      {
        fromEmail: transport.fromEmail,
        fromName: transport.fromName,
        replyTo: undefined,
        using: 'platform',
      },
      { storeId },
    )
    const owners = await ownerEmails(tx, storeId)
    let emailed = 0
    for (const to of owners) {
      const r = channel?.sendMarketing
        ? await channel.sendMarketing({ kind: 'email', to: { email: to }, subject, html, text })
        : null
      if (r?.ok) emailed++
      await tx.insert(notification).values({
        storeId,
        channel: 'platform_email',
        template: EMAILS_STOPPED_TEMPLATE,
        to,
        status: r === null ? 'skipped' : r.ok ? 'sent' : 'failed',
        providerRef: r?.ok ? r.providerRef : null,
        error: r === null ? 'platform email is not configured' : r.ok ? null : r.error,
        createdAt: now,
      })
    }
    if (owners.length === 0) {
      await tx.insert(notification).values({
        storeId,
        channel: 'platform_email',
        template: EMAILS_STOPPED_TEMPLATE,
        to: '',
        status: 'skipped',
        error: 'no owner email',
        createdAt: now,
      })
    }
    return { alerted: true, facts, emailed }
  })
}

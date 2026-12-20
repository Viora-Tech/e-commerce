/** SOURCE OF TRUTH: contractAlert, deliverContractAlertRow
 * WHAT:  What the team is told when a company signs a contract or asks for a change on its private
 *        link (`contract.signed`, `contract.change_asked`), and the email that carries it.
 * WHY:   The signer acts on a page nobody at the store is watching. The email and the browser push
 *        (`push/messages.ts`) say the same thing, and go only to members who may see customers and
 *        left the alert on (Account → Notifications).
 */
import { siteConfig } from '@commerce/config/site'
import {
  company,
  companyContract,
  type Db,
  notification,
  outboxEvent,
  withStore,
} from '@commerce/db'
import type { NotificationChannel, NotificationRegistry } from '@commerce/notifications'
import { eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { sendStatus } from '../email-suppression/guard'
import { escapeHtml } from '../marketing/email'
import { marketingChannels } from '../marketing/send'
import { alertMembers } from '../member-account/alerts'
import type { OutboxPayload } from '../outbox/types'
import { permissions } from '../permissions/statement'
import { registriesForStore } from '../plugins/registries'

/** The template id the alert is logged under in `notification` (no order, email only). */
const TEMPLATE = 'contract_update'

const CONTRACT_EVENTS = ['contract.signed', 'contract.change_asked'] as const
type ContractEventType = (typeof CONTRACT_EVENTS)[number]

export const isContractEvent = (type: string | undefined): type is ContractEventType =>
  (CONTRACT_EVENTS as readonly (string | undefined)[]).includes(type)

/** Names come from forms: one line each, so they cannot break a subject or a notification. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

type ContractAlert = {
  contractId: string
  title: string
  /** One line under the title: the contract, or what the company wrote. */
  body: string
  /** Admin path of the contract. */
  url: string
}

/** The news in one row of the outbox; null when the contract is gone. */
export async function contractAlert(
  ctx: StoreContext,
  type: ContractEventType,
  payload: OutboxPayload,
): Promise<ContractAlert | null> {
  if (!payload.contractId) return null
  const [c] = await ctx.tx
    .select({
      id: companyContract.id,
      name: companyContract.name,
      signedName: companyContract.signedName,
      companyId: companyContract.companyId,
      companyName: company.name,
    })
    .from(companyContract)
    .innerJoin(company, eq(company.id, companyContract.companyId))
    .where(eq(companyContract.id, payload.contractId))
  if (!c) return null
  const who = oneLine(c.companyName)
  const name = oneLine(c.name)
  const url = `/customers/companies/${encodeURIComponent(c.companyId)}/contracts/${encodeURIComponent(c.id)}`
  if (type === 'contract.signed') {
    const by = c.signedName ? `Signed by ${oneLine(c.signedName)}: ` : ''
    return { contractId: c.id, title: `${who} signed a contract`, body: `${by}${name}`, url }
  }
  return {
    contractId: c.id,
    title: `${who} asked for a change to a contract`,
    body: `${name}: ${payload.message?.trim() ?? ''}`,
    url,
  }
}

type ContractAlertDeps = {
  settingsSecret: string
  /** Admin origin for the link in the email (`ADMIN_URL`). */
  adminUrl: string
  registry?: NotificationRegistry | undefined
  channels?: NotificationChannel[] | undefined
}

/**
 * The worker's half for a `contract.*` row: email every member who has the alert on. Returns
 * false for any other row. A failed send is logged, not retried.
 */
export async function deliverContractAlertRow(
  db: Db,
  job: { storeId: string; outboxId: string },
  deps: ContractAlertDeps,
): Promise<boolean> {
  return withStore(db, job.storeId, async (tx) => {
    const [row] = await tx.select().from(outboxEvent).where(eq(outboxEvent.id, job.outboxId))
    const type = row?.type
    if (!row || !isContractEvent(type)) return false
    const ctx = { tx, storeId: job.storeId }
    const alert = await contractAlert(ctx, type, row.payload as OutboxPayload)
    if (!alert) return true
    const members = (
      await alertMembers(tx, job.storeId, 'contractUpdate', permissions.CUSTOMERS_READ)
    ).filter((m) => m.prefs.contractUpdate.email)
    if (members.length === 0) return true
    const registry = deps.registry ?? (await registriesForStore(tx, job.storeId)).notifications
    const { email } = await marketingChannels(tx, job.storeId, {
      registry,
      settingsSecret: deps.settingsSecret,
      storefrontUrl: '',
      channels: deps.channels,
    })
    if (!email?.sendMarketing) return true
    const text = [
      alert.body,
      `Open it here: ${deps.adminUrl.replace(/\/$/, '')}${alert.url}`,
      `You can turn this email off in Account → Notifications.\n\n${siteConfig.brand.name}`,
    ].join('\n\n')
    const html = `<div style="white-space:pre-wrap;font-family:sans-serif">${escapeHtml(text)}</div>`
    for (const { email: to } of members) {
      const r = await email.sendMarketing({
        kind: 'email',
        to: { email: to },
        subject: alert.title,
        html,
        text,
      })
      await tx.insert(notification).values({
        storeId: job.storeId,
        channel: email.id,
        template: TEMPLATE,
        to,
        status: sendStatus(r),
        providerRef: r.ok ? r.providerRef : null,
        error: r.ok ? null : r.error,
      })
    }
    return true
  })
}

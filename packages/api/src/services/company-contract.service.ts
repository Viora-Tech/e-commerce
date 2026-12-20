import {
  companyContracts,
  companyDraftOrders,
  companyOrderDues,
  contractInForce,
  contractSignerIds,
  contractsOn,
  type DeliverOptions,
  deliverEmailTo,
  earlierContractTexts,
  getContract,
  listCatalogs,
  type SentContract,
  type StoreContext,
  sendContract,
  storefrontOriginFor,
} from '@commerce/core'
import { formatInZone } from '@commerce/dates'
import { company, customer, store } from '@commerce/db'
import { renderContractToBuffer } from '@commerce/invoices/render'
import { ORPCError } from '@orpc/server'
import { asc, eq } from 'drizzle-orm'
import { storeRegistries } from './apps.service'

/**
 * Contracts with companies, for the admin: what the company page and the "New contract" page
 * load, and sending the private link by email. The rules live in core `contracts/`; here are only
 * the joins a page needs and the email itself.
 */

async function storeZone(ctx: StoreContext) {
  const [row] = await ctx.tx
    .select({ name: store.name, timezone: store.timezone })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  return row ?? { name: '', timezone: 'Asia/Kolkata' }
}

/** The company page's contracts, who signs, the terms in use and due dates; null while off. */
export async function contractOverview(ctx: StoreContext, companyId: string) {
  if (!(await contractsOn(ctx))) return null
  const contracts = await companyContracts(ctx, companyId)
  const signerIds = await contractSignerIds(ctx, companyId)
  const inForce = await contractInForce(ctx, companyId)
  return {
    contracts,
    signerIds,
    terms: inForce
      ? {
          contractId: inForce.id,
          name: inForce.name,
          paymentTerms: inForce.paymentTerms,
          signedAt: inForce.signedAt,
        }
      : null,
    dues: await companyOrderDues(ctx, companyId),
  }
}

/** What a contract can be made of: the company's contacts and draft orders, and price lists. */
export async function contractOptions(ctx: StoreContext, companyId: string) {
  if (!(await contractsOn(ctx))) return null
  const [row] = await ctx.tx
    .select({ id: company.id, name: company.name })
    .from(company)
    .where(eq(company.id, companyId))
  if (!row) return null
  const contacts = await ctx.tx
    .select({ id: customer.id, name: customer.name, email: customer.email })
    .from(customer)
    .where(eq(customer.companyId, companyId))
    .orderBy(asc(customer.name), asc(customer.email))
  const signerIds = await contractSignerIds(ctx, companyId)
  const catalogs = await listCatalogs(ctx)
  return {
    company: row,
    storeName: (await storeZone(ctx)).name,
    contacts: contacts.map((c) => ({ ...c, signs: signerIds.includes(c.id) })),
    priceLists: catalogs
      .filter((c) => c.status === 'active')
      .map((c) => ({ id: c.id, name: c.name })),
    draftOrders: await companyDraftOrders(ctx, companyId),
    earlierTexts: await earlierContractTexts(ctx),
  }
}

type SendDeps = { settingsSecret: string; storefrontUrl: string } & Pick<DeliverOptions, 'channels'>

/** The email the private link travels in, built from the shared email blocks. */
function contractEmail(sent: SentContract, url: string, timeZone: string) {
  const { snapshot } = sent
  const until = formatInZone(
    sent.expiresAt,
    { day: 'numeric', month: 'long', year: 'numeric' },
    { timeZone },
  )
  return {
    customerName: sent.signerName?.split(' ')[0] ?? '',
    custom: {
      subject: `${snapshot.storeName}: ${snapshot.name} to read and sign`,
      message: [
        `${snapshot.storeName} has sent you "${snapshot.name}" for ${snapshot.companyName}.`,
        'Open the private link below to read it, sign it or ask for a change. You do not need an account.',
        `The link works until ${until}. Anyone who has it can open the contract, so please do not forward this email.`,
      ].join('\n\n'),
    },
    links: [{ label: 'Read and sign', url }],
  }
}

/**
 * Sends a contract, or sends it again with a new link. The email goes out inside the same
 * transaction: if it cannot be sent, the contract and any earlier link stay as they were.
 */
export async function sendContractEmail(
  ctx: StoreContext,
  input: { id: string; actor: string | null },
  deps: SendDeps,
) {
  const sent = await sendContract(ctx, input.id, input.actor)
  const origin = await storefrontOriginFor(ctx.tx, ctx.storeId, deps.storefrontUrl)
  const { timezone } = await storeZone(ctx)
  const { notifications } = await storeRegistries(ctx.tx, ctx.storeId)
  const results = await deliverEmailTo(
    ctx,
    'customer_message',
    sent.email,
    contractEmail(sent, `${origin}/contract/${sent.token}`, timezone),
    {
      registry: notifications,
      settingsSecret: deps.settingsSecret,
      requires: 'email',
      ...(deps.channels ? { channels: deps.channels } : {}),
    },
  )
  if (results.length === 0) {
    throw new ORPCError('PRECONDITION_FAILED', {
      message: 'Set up an email channel in Settings → Notifications first',
    })
  }
  if (!results.some((r) => r.ok)) {
    throw new ORPCError('BAD_GATEWAY', {
      message: results[0]?.error
        ? `The contract was not sent: ${results[0].error}`
        : 'The contract was not sent',
    })
  }
  return { id: sent.id, sentTo: sent.email, expiresAt: sent.expiresAt }
}

/** The signed copy as a PDF, printed from the frozen copy. Null when it is not signed. */
export async function signedContractPdf(ctx: StoreContext, id: string) {
  const c = await getContract(ctx, id)
  if (!c?.snapshot || c.status !== 'signed' || !c.signature || !c.signedAt) return null
  const { timezone } = await storeZone(ctx)
  const bytes = await renderContractToBuffer({
    snapshot: c.snapshot,
    sha256: c.snapshotSha256,
    signed: {
      name: c.signedName ?? '',
      signature: c.signature,
      atLabel: formatInZone(
        c.signedAt,
        { dateStyle: 'medium', timeStyle: 'short' },
        { timeZone: timezone },
      ),
      ip: c.signedIp,
      device: c.signedUserAgent,
    },
  })
  return { name: c.name, bytes }
}

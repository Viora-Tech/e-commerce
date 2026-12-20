/** SOURCE OF TRUTH: companyContracts.* — WHAT: contracts with companies: the company page's list, the new contract page's choices, preview, save, send, cancel, delete, the signed PDF, who signs, and what a signed contract gives a new draft order / WHY: Customers › Companies › Contracts / WHERE: rules in core contracts/, email and PDF in services/company-contract.service.ts. Every procedure answers null or refuses while the store has contracts off */
import { loadEnv, settingsSecret } from '@commerce/config'
import {
  buildContractSnapshot,
  ContractDraftSchema,
  ContractError,
  cancelContract,
  contractDraftTerms,
  contractInForce,
  contractsOn,
  deleteContract,
  getContract,
  permissions,
  requireContracts,
  saveContract,
  setContractSigner,
  setContractsOn,
} from '@commerce/core'
import { contractFilename } from '@commerce/invoices/render'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { BULK_MAX, can, heavy } from '../procedures'
import {
  contractOptions,
  contractOverview,
  sendContractEmail,
  signedContractPdf,
} from '../services/company-contract.service'

const ById = z.object({ id: z.uuid() })
const ByCompany = z.object({ companyId: z.uuid() })

const storeContext = (context: {
  tx: Parameters<typeof contractsOn>[0]['tx']
  scope: { storeId: string }
}) => ({ tx: context.tx, storeId: context.scope.storeId })

/** A refusal in the merchant's words, as a 4xx the admin shows as it is. */
export async function contractRefusal<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (!(err instanceof ContractError)) throw err
    const missing = err.code === 'CONTRACT_NOT_FOUND' || err.code === 'CONTRACTS_OFF'
    throw new ORPCError(missing ? 'NOT_FOUND' : 'BAD_REQUEST', {
      message: err.message,
      data: { code: err.code },
    })
  }
}

export const companyContractsRouter = {
  /** Whether this store uses contracts with companies. */
  settings: can(permissions.CUSTOMERS_READ).handler(async ({ context }) => ({
    enabled: await contractsOn(storeContext(context)),
  })),

  /** Turns contracts with companies on or off; off stops links already sent and deletes nothing. */
  updateSettings: can(permissions.SETTINGS_MANAGE)
    .input(z.object({ enabled: z.boolean() }))
    .handler(async ({ context, input }) => {
      await setContractsOn(storeContext(context), input.enabled)
      return input
    }),

  /** A company's contracts, who signs them, the payment terms in use and when its orders are due. */
  overview: can(permissions.CUSTOMERS_READ)
    .input(ByCompany)
    .handler(({ context, input }) => contractOverview(storeContext(context), input.companyId)),

  /** What a new contract can use: the company's contacts and draft orders, price lists and earlier texts. */
  options: can(permissions.CUSTOMERS_READ)
    .input(ByCompany)
    .handler(({ context, input }) => contractOptions(storeContext(context), input.companyId)),

  /** One contract with its frozen copy, signature and history; null when there is none. */
  get: can(permissions.CUSTOMERS_READ)
    .input(ById)
    .handler(async ({ context, input }) => {
      const ctx = storeContext(context)
      const contract = (await contractsOn(ctx)) ? await getContract(ctx, input.id) : null
      if (!contract) return null
      const inForce = (await contractInForce(ctx, contract.companyId))?.id === contract.id
      return { ...contract, inForce }
    }),

  /** What the company would read if this contract were sent now; nothing is saved. */
  preview: can(permissions.CUSTOMERS_READ)
    .input(ContractDraftSchema)
    .handler(({ context, input }) =>
      contractRefusal(async () => {
        const ctx = storeContext(context)
        await requireContracts(ctx)
        return buildContractSnapshot(ctx, input)
      }),
    ),

  /** Saves a contract as a draft (a new one without an id); a sent or signed one is refused. */
  save: can(permissions.CUSTOMERS_WRITE)
    .input(z.object({ id: z.uuid().optional(), contract: ContractDraftSchema }))
    .handler(({ context, input }) =>
      contractRefusal(() =>
        saveContract(
          storeContext(context),
          { ...input.contract, id: input.id },
          context.session.user.email,
        ),
      ),
    ),

  /** Emails the contact a private link to read and sign; sending again stops the earlier link. */
  send: can(permissions.CUSTOMERS_WRITE)
    .use(heavy('bulk'))
    .input(ById)
    .handler(({ context, input }) =>
      contractRefusal(() =>
        sendContractEmail(
          storeContext(context),
          { id: input.id, actor: context.session.user.email },
          { settingsSecret: settingsSecret(), storefrontUrl: loadEnv(process.env).STOREFRONT_URL },
        ),
      ),
    ),

  /** Stops a sent contract's link and makes it a draft again; a signed one is refused. */
  cancelLink: can(permissions.CUSTOMERS_WRITE)
    .input(ById)
    .handler(({ context, input }) =>
      contractRefusal(async () => {
        await cancelContract(storeContext(context), input.id, context.session.user.email)
        return { id: input.id }
      }),
    ),

  /** Deletes a contract nobody signed; a signed one is refused. */
  delete: can(permissions.CUSTOMERS_DELETE)
    .input(ById)
    .handler(({ context, input }) =>
      contractRefusal(() => deleteContract(storeContext(context), input.id)),
    ),

  /** Marks a contact as one who signs this company's contracts, or takes that away. */
  setSigner: can(permissions.CUSTOMERS_WRITE)
    .input(ByCompany.extend({ customerId: z.uuid(), signs: z.boolean() }))
    .handler(({ context, input }) =>
      contractRefusal(async () => {
        await setContractSigner(storeContext(context), input)
        return { signs: input.signs }
      }),
    ),

  /** The signed copy as a PDF. */
  pdf: can(permissions.CUSTOMERS_READ)
    .use(heavy('bulk'))
    .input(ById)
    .handler(({ context, input }) =>
      contractRefusal(async () => {
        const pdf = await signedContractPdf(storeContext(context), input.id)
        if (!pdf) throw new ORPCError('NOT_FOUND', { message: 'This contract is not signed yet' })
        return new File([pdf.bytes as Uint8Array<ArrayBuffer>], contractFilename(pdf.name, true), {
          type: 'application/pdf',
        })
      }),
    ),

  /** The payment terms and prices a signed contract gives this customer's new draft order; null without one. */
  draftTerms: can(permissions.DRAFTS_WRITE)
    .input(z.object({ customerId: z.uuid(), variantIds: z.array(z.uuid()).max(BULK_MAX) }))
    .handler(({ context, input }) => contractDraftTerms(storeContext(context), input)),
}

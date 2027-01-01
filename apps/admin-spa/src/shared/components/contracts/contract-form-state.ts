/** The new contract page's form: what it starts with, what it sends, and what is still missing. */
import { CONTRACT_LINK_DAYS, CONTRACT_TEMPLATES } from '@commerce/core/contracts'
import type { contractFormContent } from '@/data/contracts'
import type { api } from '@/lib/api-client'
import type { ContractDetail, ContractOptions } from './contract-types'

type SavePayload = Parameters<typeof api.companyContracts.save>[0]['contract']

export type ContractFormValues = {
  name: string
  /** A built-in template's key, or `own` for the store's own text. */
  templateKey: string
  body: string
  /** '' for none, as for the other optional picks. */
  catalogId: string
  paymentTerms: SavePayload['paymentTerms']
  startsOn: string
  endsOn: string
  draftOrderId: string
  signerCustomerId: string
  linkDays: number
}

/** The template key of a text that came from one of the store's earlier contracts. */
export const OWN_TEXT = 'own'

/** One year from `day`, less a day: a contract from 1 Jan 2027 ends on 31 Dec 2027. */
function yearFrom(day: string): string {
  const end = new Date(`${day}T00:00:00Z`)
  end.setUTCFullYear(end.getUTCFullYear() + 1)
  end.setUTCDate(end.getUTCDate() - 1)
  return end.toISOString().slice(0, 10)
}

/** A template's name with the contract's first year: "Supply agreement 2027". */
export const templateName = (name: string, startsOn: string): string =>
  `${name} ${startsOn.slice(0, 4)}`

export function newContractForm(options: ContractOptions, today: string): ContractFormValues {
  const [supply] = CONTRACT_TEMPLATES
  const signer =
    options.contacts.find((c) => c.signs) ??
    (options.contacts.length === 1 ? options.contacts[0] : undefined)
  return {
    name: templateName(supply.name, today),
    templateKey: supply.key,
    body: supply.body,
    catalogId: '',
    paymentTerms: 'net_30',
    startsOn: today,
    endsOn: yearFrom(today),
    draftOrderId: '',
    signerCustomerId: signer?.id ?? '',
    linkDays: CONTRACT_LINK_DAYS,
  }
}

export const savedContractForm = (c: ContractDetail): ContractFormValues => ({
  name: c.name,
  templateKey: c.templateKey ?? OWN_TEXT,
  body: c.body,
  catalogId: c.catalogId ?? '',
  paymentTerms: c.paymentTerms as SavePayload['paymentTerms'],
  startsOn: c.startsOn,
  endsOn: c.endsOn ?? '',
  draftOrderId: c.draftOrderId ?? '',
  signerCustomerId: c.signerCustomerId ?? '',
  linkDays: c.linkDays,
})

export const contractPayload = (companyId: string, f: ContractFormValues): SavePayload => ({
  companyId,
  name: f.name.trim(),
  templateKey: f.templateKey,
  body: f.body,
  catalogId: f.catalogId || null,
  paymentTerms: f.paymentTerms,
  startsOn: f.startsOn,
  endsOn: f.endsOn || null,
  draftOrderId: f.draftOrderId || null,
  signerCustomerId: f.signerCustomerId || null,
  linkDays: f.linkDays,
})

type ContractProblem = keyof typeof contractFormContent.problems

/** What stops a draft from being saved, then what else stops it from being sent. */
export function contractProblem(
  f: ContractFormValues,
  to: 'save' | 'send',
): ContractProblem | null {
  if (!f.name.trim()) return 'name'
  if (f.endsOn && f.endsOn < f.startsOn) return 'dates'
  if (to === 'save') return null
  if (!f.body.trim()) return 'text'
  return f.signerCustomerId ? null : 'signer'
}

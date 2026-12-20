import type { companyContractsContent, contractsContent } from '@/data/contracts'

type Short = typeof contractsContent.terms
type Long = typeof companyContractsContent.paymentTerms.long

/** "30 days": payment terms in a few words, or `none` when there are none. */
export const termsLabel = (
  labels: { readonly [K in keyof Short]: string },
  terms: string | null | undefined,
  none: string,
): string => (terms && Object.hasOwn(labels, terms) ? labels[terms as keyof Short] : none)

/** "30 days after the invoice": payment terms as a line of their own. */
export const termsLine = (labels: { readonly [K in keyof Long]: string }, terms: string): string =>
  Object.hasOwn(labels, terms) ? labels[terms as keyof Long] : terms

/** A stored calendar day as an instant that prints as that day in any Indian or western zone. */
export const dayDate = (day: string): Date => new Date(`${day}T12:00:00Z`)

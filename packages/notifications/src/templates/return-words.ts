/** SOURCE OF TRUTH: what a return message calls things — WHAT: the request's number, and whether it is a return with an exchange or a claim with a replacement / WHY: one wording for the email and the text */
import type { TemplateData } from '../types'

export const ret = (d: TemplateData): string => d.returnInfo?.label ?? ''
/** What the new item is called: a claim's is a replacement, a swapped size an exchange. */
export const newItem = (d: TemplateData): string =>
  d.returnInfo?.kind === 'warranty' ? 'replacement' : 'exchange'
export const forRequest = (d: TemplateData): string =>
  `${d.returnInfo?.kind === 'warranty' ? 'warranty claim' : 'return'} ${ret(d)}`
export const fromOrder = (d: TemplateData): string =>
  d.returnInfo?.originalOrderNumber ? ` (order #${d.returnInfo.originalOrderNumber})` : ''

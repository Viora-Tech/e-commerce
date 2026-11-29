/** Types the Companies pages share, read from the API's answers. */
import type { api } from '@/lib/api-client'

export type CompanyRow = Awaited<ReturnType<typeof api.companies.list>>[number]
export type CompanyDetail = NonNullable<Awaited<ReturnType<typeof api.companies.get>>>
export type CompanyContact = CompanyDetail['contacts'][number]
export type CompanyOrder = CompanyDetail['orders'][number]
export type CompanyAddress = NonNullable<CompanyDetail['billingAddress']>

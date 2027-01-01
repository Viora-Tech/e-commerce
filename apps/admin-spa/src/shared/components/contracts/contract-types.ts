/** Types the contract pages share, read from the API's answers. */
import type { api } from '@/lib/api-client'

export type ContractOverview = NonNullable<
  Awaited<ReturnType<typeof api.companyContracts.overview>>
>
export type ContractRow = ContractOverview['contracts'][number]
export type ContractOptions = NonNullable<Awaited<ReturnType<typeof api.companyContracts.options>>>
export type ContractDetail = NonNullable<Awaited<ReturnType<typeof api.companyContracts.get>>>

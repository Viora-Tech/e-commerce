'use client'

import { contractCopy } from './contract-copy'

/** The signing page's words for its client pieces, in the language the server picked. */
export const useContractCopy = (locale: string) => contractCopy(locale)

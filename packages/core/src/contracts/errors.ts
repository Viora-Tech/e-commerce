/** SOURCE OF TRUTH: company contract errors — WHAT: why a contract action was refused, in words the merchant or the signer can act on / WHY: the API and the signing page show the message as it is */
import { CommerceError } from '../errors'

type ContractErrorCode =
  | 'CONTRACTS_OFF'
  | 'CONTRACT_NOT_FOUND'
  | 'CONTRACT_SIGNED'
  | 'CONTRACT_SENT'
  | 'CONTRACT_NOT_SENT'
  | 'CONTRACT_INVALID'
  | 'CONTRACT_LINK_GONE'
  | 'CONTRACT_CHANGED'
  | 'COMPANY_HAS_SIGNED_CONTRACT'

export class ContractError extends CommerceError {
  constructor(code: ContractErrorCode, message: string, storeId?: string) {
    super(code, message, { storeId })
  }
}

/** SOURCE OF TRUTH: InventoryError — WHAT: a stock rule the merchant broke (negative stock, a bad shared-stock link) / WHY: it is a 400, not a 500, and its own file so stock modules can throw it without a cycle */
import { CommerceError } from '../errors'

/** A stock rule the merchant broke (negative stock, a bad shared-stock link): a 400, not a 500. */
export class InventoryError extends CommerceError {}

import { CommerceError } from '../errors'

/** A stock rule the merchant broke (negative stock, a bad shared-stock link): a 400, not a 500. */
export class InventoryError extends CommerceError {}

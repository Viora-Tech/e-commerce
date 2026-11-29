/** SOURCE OF TRUTH: Meta Graph error value — WHAT: a refused or unreachable Graph call with Meta's code, subcode and transient flag / WHY: kept free of imports so the error sorter and its tests load nothing else */

/** A Graph refusal or transport failure, with Meta's own fields for `classifyMetaError`. */
export class MetaGraphError extends Error {
  constructor(
    message: string,
    /** HTTP status; 0 when Meta could not be reached. */
    readonly status: number,
    readonly code: number | null = null,
    readonly subcode: number | null = null,
    readonly isTransient: boolean = false,
  ) {
    super(message)
    this.name = 'MetaGraphError'
  }
}

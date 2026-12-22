/*
 * What a shopper's own return request must carry, checked in the browser and again on the server:
 * the account return form, the public "Return or claim" page's refund and `sendReturnRequest`.
 * Returns staff open in the admin skip these rules.
 */

/** The shortest "Tell us what happened" a return takes, as for a warranty claim. */
export const RETURN_NOTE_MIN = 10

export type ReturnProofGap = 'note' | 'photos'

/** The proof a return still lacks: the shopper's own words and at least one photo. */
export function returnProofGaps(r: { note: string; photos: number }): ReturnProofGap[] {
  const gaps: ReturnProofGap[] = []
  if (r.note.trim().length < RETURN_NOTE_MIN) gaps.push('note')
  if (r.photos === 0) gaps.push('photos')
  return gaps
}

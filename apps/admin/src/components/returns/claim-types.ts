import type { api } from '@/lib/api-client'

/** `aftercare.getClaimOrder`: the order, its items and how long each is covered. */
export type ClaimOrder = NonNullable<Awaited<ReturnType<typeof api.aftercare.getClaimOrder>>>

/** A photo or video added to a claim by staff. */
export type ClaimMedia = { url: string; video: boolean }
export const CLAIM_PHOTO_MAX = 3

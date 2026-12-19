import { isTrackingLink } from '@commerce/core'
import { z } from 'zod'

const NUMBER_MAX = 60

/**
 * A tracking number as staff type it: up to 60 characters, or a courier's tracking link pasted
 * in its place, which core reads the number from (`resolveTracking`, order 2614).
 */
export const trackingNumberInput = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v.length <= NUMBER_MAX || isTrackingLink(v), {
    message: `A tracking number has at most ${NUMBER_MAX} characters`,
  })

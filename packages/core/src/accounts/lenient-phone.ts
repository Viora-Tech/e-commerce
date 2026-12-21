import { z } from 'zod'
import { normalisePhone } from './phone'

/**
 * A phone field the API accepts as before (any text up to `max`), except that a valid number
 * is saved as E.164: "98765 43210" and "+91 98765-43210" both become "+919876543210". Text that
 * is not a valid number is kept as typed, so an old record can still be saved untouched.
 */
export const lenientPhone = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => normalisePhone(v) ?? v)

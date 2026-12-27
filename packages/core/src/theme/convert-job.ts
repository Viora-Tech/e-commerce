/** SOURCE OF TRUTH: theme convert job — WHAT: the worker queue that converts an uploaded Shopify theme to one-file sections after an import or an Edit code publish / WHY: Liquid is hard to read and edit; sections switch to the readable format only after a byte-for-byte check (apps/storefront-rs/docs/theme-convert.md) */
import type { StoreTx } from '@commerce/db'
import { themeImportFor } from '../theme-import/bundle-store'

/** Consumed by worker-rs (`theme-convert` in `RUST_WORKER_JOBS`); nothing reads it otherwise. */
export const THEME_CONVERT_QUEUE = '{themes}-convert'
export const THEME_CONVERT_JOB = 'theme.convert'

export type ThemeConvertJob = { storeId: string; themeId: string }

/** The slice of a BullMQ queue the admin needs to ask for a conversion. */
export type ThemeConvertQueue = {
  add(
    name: string,
    data: ThemeConvertJob,
    opts?: {
      jobId?: string
      delay?: number
      attempts?: number
      removeOnComplete?: boolean
      removeOnFail?: boolean
    },
  ): Promise<unknown>
}

/**
 * Waits this long first: a burst of imports and publishes shares one job (same `jobId`, a
 * repeat add while it waits is a no-op), and the job reads the theme as it is when it runs.
 */
export const THEME_CONVERT_DELAY_MS = 10 * 60_000

/**
 * Asks the worker to convert an imported (Liquid) theme. Our own themes are skipped. Never fails
 * the caller: a lost job only means the theme stays on Liquid until the next publish.
 */
export async function queueThemeConvert(
  tx: StoreTx,
  queue: ThemeConvertQueue | undefined,
  job: ThemeConvertJob,
): Promise<boolean> {
  if (!queue) return false
  try {
    if (!(await themeImportFor(tx, job.themeId))) return false
    await queue.add(THEME_CONVERT_JOB, job, {
      jobId: job.themeId,
      delay: THEME_CONVERT_DELAY_MS,
      attempts: 2,
      removeOnComplete: true,
      removeOnFail: true,
    })
    return true
  } catch {
    // Redis unavailable: the theme keeps rendering on Liquid.
    return false
  }
}

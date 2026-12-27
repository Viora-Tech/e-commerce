/** SOURCE OF TRUTH: theme convert job tests — WHAT: who gets a convert job and with which options / WHY: one debounced job per imported theme, never an error for the merchant */
import type { StoreTx } from '@commerce/db'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const imported = new Set<string>()
vi.mock('../theme-import/bundle-store', () => ({
  themeImportFor: async (_tx: unknown, themeId: string) => (imported.has(themeId) ? { themeId } : null),
}))

const { queueThemeConvert, THEME_CONVERT_DELAY_MS, THEME_CONVERT_JOB } = await import('./convert-job')

const tx = {} as StoreTx
const job = { storeId: 'store-1', themeId: 'theme-1' }

describe('queueThemeConvert', () => {
  beforeEach(() => imported.clear())

  it('adds one delayed job per imported theme, keyed by the theme', async () => {
    imported.add('theme-1')
    const add = vi.fn(async () => undefined)
    expect(await queueThemeConvert(tx, { add }, job)).toBe(true)
    expect(add).toHaveBeenCalledWith(THEME_CONVERT_JOB, job, {
      jobId: 'theme-1',
      delay: THEME_CONVERT_DELAY_MS,
      attempts: 2,
      removeOnComplete: true,
      removeOnFail: true,
    })
    expect(THEME_CONVERT_DELAY_MS).toBe(600_000)
  })

  it('skips our own themes and a missing queue', async () => {
    const add = vi.fn(async () => undefined)
    expect(await queueThemeConvert(tx, { add }, job)).toBe(false)
    expect(add).not.toHaveBeenCalled()
    imported.add('theme-1')
    expect(await queueThemeConvert(tx, undefined, job)).toBe(false)
  })

  it('never throws when Redis is down', async () => {
    imported.add('theme-1')
    const add = vi.fn(async () => {
      throw new Error('ECONNREFUSED')
    })
    expect(await queueThemeConvert(tx, { add }, job)).toBe(false)
  })
})

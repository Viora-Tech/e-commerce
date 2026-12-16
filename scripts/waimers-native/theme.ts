/**
 * The store and themes every script here works on: Waimers on the LOCAL database, the local copy
 * of the theme live on www.waimers.in (only read) and the native theme built from it (the only
 * one written). "Waimers native (draft)", the first try at it, is left alone.
 */
import { loadEnv } from '@commerce/config'
import { listThemes, type ThemeRecord } from '@commerce/core'
import { createDb, type StoreTx, store, withStore } from '@commerce/db'
import { eq } from 'drizzle-orm'

export const STORE_SLUG = 'waimers'
/** Made by import-live.ts. */
export const COPY_NAME = 'Live copy (Zero Drift)'
/** Made by seed-draft.ts. */
export const NATIVE_NAME = 'Waimers native v2'

export const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function assertLocal(url: string) {
  const host = new URL(url).hostname
  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(`waimers-native: refusing a non-local database (${host})`)
  }
}

/** Runs `work` in one transaction on the local Waimers store. */
export async function inWaimers<T>(work: (tx: StoreTx, storeId: string) => Promise<T>): Promise<T> {
  const env = loadEnv(process.env)
  assertLocal(env.DATABASE_URL)
  assertLocal(env.DATABASE_URL_OWNER)
  const owner = createDb(env.DATABASE_URL_OWNER)
  const [found] = await owner.select({ id: store.id }).from(store).where(eq(store.slug, STORE_SLUG))
  if (!found) throw new Error(`waimers-native: no store "${STORE_SLUG}"`)
  return withStore(createDb(env.DATABASE_URL), found.id, (tx) => work(tx, found.id))
}

/** The live copy, and the native theme when it has been made; never a published one. */
export async function waimersThemes(
  tx: StoreTx,
): Promise<{ copy: ThemeRecord; native: ThemeRecord | undefined }> {
  const themes = await listThemes(tx)
  const copy = themes.find((t) => t.name === COPY_NAME)
  if (!copy) throw new Error('waimers-native: run import-live.ts --apply first')
  const native = themes.find((t) => t.name === NATIVE_NAME)
  if (native?.role === 'main') throw new Error(`waimers-native: "${NATIVE_NAME}" is published`)
  return { copy, native }
}

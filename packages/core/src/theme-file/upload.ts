/** SOURCE OF TRUTH: uploading a theme file — WHAT: a checked theme file (`read.ts`) stored as a NEW unpublished theme of this shop, inside the request's one transaction / WHY: the live theme and every other theme stay as they are, and a failure leaves nothing behind */
import {
  media,
  newId,
  type StoreTx,
  theme,
  themeFile,
  themeImport,
  themeTemplate,
} from '@commerce/db'
import { eq, inArray } from 'drizzle-orm'
import { assertThemeRoom } from '../theme/library'
import type { Theme } from '../theme/schema'
import { THEME_ASSETS_PATH, THIS_THEME_ASSETS } from './format'
import { themeNeeds } from './needs'
import { readThemeFile } from './read'

/** The file id of a logo this shop's Files do not have: the picture still draws from its address. */
const NOT_IN_FILES = 'not-in-files'

/** The logos and favicon name this shop's own file when it has the same picture, never another's. */
async function withOwnBrandMedia(tx: StoreTx, settings: Theme): Promise<Theme> {
  const { logo, logoDark, favicon } = settings.brand
  const urls = [logo, logoDark, favicon].flatMap((m) => (m ? [m.url] : []))
  if (urls.length === 0) return settings
  const rows = await tx
    .select({ id: media.id, url: media.url })
    .from(media)
    .where(inArray(media.url, urls))
  const ids = new Map(rows.map((r) => [r.url, r.id]))
  const own = (ref: typeof logo): typeof logo =>
    ref ? { url: ref.url, mediaId: ids.get(ref.url) ?? NOT_IN_FILES } : null
  return {
    ...settings,
    brand: {
      ...settings.brand,
      logo: own(logo),
      favicon: own(favicon),
      ...(logoDark === undefined ? {} : { logoDark: own(logoDark) }),
    },
  }
}

/** Stores an uploaded theme file as a new unpublished theme. Throws `ThemeImportError`. */
export async function uploadThemeFile(
  tx: StoreTx,
  storeId: string,
  zip: Uint8Array,
  by?: string,
): Promise<{ themeId: string; name: string }> {
  const read = readThemeFile(zip)
  await assertThemeRoom(tx)
  const themeId = newId()
  // Links to the theme's own files get the new theme's id.
  const own = <T>(value: T): T =>
    JSON.parse(
      JSON.stringify(value).replaceAll(THIS_THEME_ASSETS, `${THEME_ASSETS_PATH}${themeId}/`),
    ) as T

  const settings = await withOwnBrandMedia(tx, own(read.settings))
  const { name } = read.manifest
  await tx.insert(theme).values({
    id: themeId,
    storeId,
    name,
    role: 'unpublished',
    preset: settings.preset,
    settings,
    updatedBy: by ?? null,
  })
  if (read.templates.length) {
    await tx.insert(themeTemplate).values(
      read.templates.map((t) => ({
        id: newId(),
        storeId,
        themeId,
        template: t.template,
        suffix: t.suffix,
        sections: own(t.sections),
        draft: t.draft ? own(t.draft) : null,
      })),
    )
  }
  for (let i = 0; i < read.files.length; i += 100) {
    await tx
      .insert(themeFile)
      .values(read.files.slice(i, i + 100).map((f) => ({ ...f, id: newId(), storeId, themeId })))
  }
  if (read.imported) {
    const { report, settings: values, ...rest } = read.imported
    await tx.insert(themeImport).values({
      id: newId(),
      storeId,
      themeId,
      source: 'shopify',
      ...rest,
      settings: own(values),
      report,
    })
    // The report's "not in your store yet" lines are about this shop, not the one it came from.
    const { menus, collections, products, blogs } = await themeNeeds(tx, storeId, themeId)
    await tx
      .update(themeImport)
      .set({ report: { ...report, missing: { menus, collections, products, blogs } } })
      .where(eq(themeImport.themeId, themeId))
  }
  return { themeId, name }
}

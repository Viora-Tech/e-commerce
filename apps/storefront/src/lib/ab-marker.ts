import 'server-only'
import type { cookies } from 'next/headers'
import { experimentsEnabled } from './experiments'
import { runningAbTests } from './rollout-ab'
import { AB_COOKIE, AB_COOKIE_MAX_AGE } from './visitor-cookie'

type Jar = Awaited<ReturnType<typeof cookies>>

/** Whether the store runs anything that draws a page per visitor (both reads cached per version). */
async function storeIsTesting(storeId: string): Promise<boolean> {
  if ((await runningAbTests(storeId)).length > 0) return true
  return experimentsEnabled(storeId)
}

/**
 * Keeps the test marker (`AB_COOKIE`) in step from the visit beacon, a request no CDN keeps: set
 * while the store tests and the shopper allowed analytics, removed otherwise. The page after it
 * then skips the CDN and draws the visitor's arm; without it every page is the Control.
 */
export async function syncAbMarker(
  jar: Jar,
  storeId: string,
  analytics: boolean,
  secure: boolean,
): Promise<void> {
  const want = analytics && (await storeIsTesting(storeId))
  if (want) {
    jar.set(AB_COOKIE, '1', {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: AB_COOKIE_MAX_AGE,
    })
  } else if (jar.get(AB_COOKIE)) {
    jar.delete(AB_COOKIE)
  }
}

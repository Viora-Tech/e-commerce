import type { Metadata } from 'next'
import PreferencesForm from '@/components/preferences/preferences-form'
import ServerLoadFailed from '@/components/states/server-load-failed'
import { preferencesContent } from '@/data/preferences'
import { activeStoreName } from '@/lib/active-store-name'
import { appRouter, call, serverContext } from '@/lib/api'
import { didFail, loadFailure } from '@/lib/load-failure'
import { storefrontOrigin } from '@/lib/storefront-origin'

export const metadata: Metadata = { title: 'Preferences' }

export default async function Page() {
  const context = await serverContext()
  const [prefs, storeName, me] = await Promise.all([
    call(appRouter.store.getPreferences, undefined, { context }).catch(loadFailure),
    // A blank home page title falls back to this name on the storefront, so the share card uses it.
    activeStoreName(),
    call(appRouter.staff.me, {}, { context }).catch(() => null),
  ])
  // Faster product pages (beta) is the owner's alone: only they get the card and its preview link.
  const hono = me?.isOwner
    ? await call(appRouter.honoPreview.token, undefined, { context }).catch(() => null)
    : null

  if (didFail(prefs)) {
    return <ServerLoadFailed failed={prefs.failed} heading={preferencesContent.loadFailed} />
  }
  return (
    <PreferencesForm
      initial={prefs}
      storefrontOrigin={await storefrontOrigin()}
      storeName={storeName}
      honoPreviewToken={hono?.token ?? null}
    />
  )
}

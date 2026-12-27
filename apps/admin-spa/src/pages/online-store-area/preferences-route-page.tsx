import { preferencesQuery } from '@spa/lib/online-store-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import PreferencesForm from '@/components/preferences/preferences-form'
import ServerLoadFailed from '@/components/states/server-load-failed'
import { preferencesContent } from '@/data/preferences'
import { didFail } from '@/lib/load-failure'

/** Preferences: the Next page's PreferencesForm, unchanged. */
export default function PreferencesRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(preferencesQuery())

  // Early returns
  if (didFail(data.prefs)) {
    return <ServerLoadFailed failed={data.prefs.failed} heading={preferencesContent.loadFailed} />
  }

  // Render logic
  return (
    <PreferencesForm
      initial={data.prefs}
      storefrontOrigin={data.origin}
      storeName={data.storeName}
      honoPreviewToken={data.honoPreviewToken}
    />
  )
}

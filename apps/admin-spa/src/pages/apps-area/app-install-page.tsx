import { appInstallQuery } from '@spa/lib/apps-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import AppInstallPage from '@/components/apps/install/app-install-page'
import InstallStorePicker from '@/components/apps/install/install-store-picker'
import UnknownApp from '@/components/apps/install/unknown-app'

/** `/apps/install?app=<id>`: the Next page's store picker, install page or "unknown app". */
export default function AppInstallRoutePage() {
  // Hooks
  const search = useSearch({ from: '/_admin/apps/install/' })
  const { data } = useSuspenseQuery(appInstallQuery({ app: search.app ?? '', store: search.store }))

  // Early returns
  if (data.kind === 'pick') {
    return (
      <InstallStorePicker
        appId={search.app ?? ''}
        appName={data.appName}
        stores={data.stores}
        activeStoreId={data.activeId}
        installedStoreIds={data.installedIn}
      />
    )
  }
  if (data.kind === 'install') return <AppInstallPage app={data.app} />

  // Render logic
  return <UnknownApp />
}

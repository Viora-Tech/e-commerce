import AlertPreviewCard from '@/components/alert-preview-card'
import ErrorCard from '@/components/error-card'
import OrderAlertsCard from '@/components/order-alerts-card'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { usePushSettings } from '@/hooks/use-push-settings'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'

/** Store › Order alerts (Figma V2): what an alert looks like, then this phone's settings. */
export default function OrderAlertsScreen() {
  // Hooks
  const copy = useCopy(alertsCopy, alertsHi)
  const settings = usePushSettings()

  return (
    <Screen
      header={<PageHeader back eyebrow={copy.pageEyebrow} title={copy.orderAlerts} />}
      withTabBar={false}
    >
      {settings.isPending ? <SkeletonRows rows={3} /> : null}
      {settings.isError ? (
        <ErrorCard message={errorMessage(settings.error)} onRetry={() => settings.refetch()} />
      ) : null}
      {settings.data ? (
        <>
          <StaggerItem index={0}>
            <AlertPreviewCard soundOn={settings.data.soundOn} />
          </StaggerItem>
          <StaggerItem index={1}>
            <OrderAlertsCard saved={settings.data} />
          </StaggerItem>
        </>
      ) : null}
    </Screen>
  )
}

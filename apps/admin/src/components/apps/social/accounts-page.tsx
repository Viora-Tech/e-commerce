'use client'

import { InstagramLogo, YoutubeLogo } from '@commerce/ui/icons'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import NoticeBar from '@/components/layout/notice-bar'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import AccountRows from './account-rows'
import MetaConnectButton from './meta-connect-button'
import XAccountCard from './x-account-card'

async function loadAccounts() {
  const [accounts, info, settings] = await Promise.all([
    api.social.accounts(),
    api.social.connectInfo(),
    api.social.settings(),
  ])
  return { accounts, info, settings }
}

/**
 * Accounts (SS's Accounts page as cards): Instagram and Facebook through one Facebook sign-in
 * (hidden with a plain message until the platform's Meta config exists), X free (the merchant
 * taps Post on X) with optional own API keys, and YouTube coming soon.
 */
export default function SocialAccountsPage() {
  // Hooks
  const { accounts: copy } = useCopy(socialSetupContent)
  const { data, failed, retry } = useLoad(loadAccounts, [])

  // Render logic
  const meta = data?.accounts.filter((a) => a.network === 'instagram' || a.network === 'facebook')

  return (
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <PageHeader title={copy.title} summary={copy.subtitle} />
      {failed ? (
        <LoadFailedState size="page" heading={copy.loadFailed} failed={failed} onRetry={retry} />
      ) : data && meta ? (
        <>
          <DataCard
            title={
              <span className="flex items-center gap-2">
                <InstagramLogo size={18} />
                {copy.meta.title}
              </span>
            }
            subtitle={copy.meta.help}
            footer={
              data.info.connect ? (
                <MetaConnectButton
                  connect={data.info.connect}
                  onConnected={retry}
                  label={meta.length ? copy.reconnect : undefined}
                />
              ) : null
            }
          >
            <div className="flex flex-col gap-3">
              {data.info.connect ? null : <NoticeBar>{copy.meta.notSetUp}</NoticeBar>}
              <AccountRows accounts={meta} onChanged={retry} />
              <p className="text-caption text-muted-foreground">{copy.meta.needsBusiness}</p>
            </div>
          </DataCard>
          <XAccountCard
            settings={data.settings}
            accounts={data.accounts.filter((a) => a.network === 'x')}
            onChanged={retry}
          />
          <DataCard
            title={
              <span className="flex items-center gap-2">
                <YoutubeLogo size={18} />
                {copy.youtube.title}
              </span>
            }
            subtitle={copy.youtube.help}
            action={<StatusChip tone="neutral">{copy.comingSoon}</StatusChip>}
          >
            <AccountRows
              accounts={data.accounts.filter((a) => a.network === 'youtube')}
              onChanged={retry}
            />
          </DataCard>
        </>
      ) : (
        <>
          <DataCardSkeleton fields={2} />
          <DataCardSkeleton fields={3} />
        </>
      )}
    </div>
  )
}

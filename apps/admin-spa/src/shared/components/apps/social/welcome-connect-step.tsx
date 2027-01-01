'use client'

import { CheckIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import NoticeBar from '@/components/layout/notice-bar'
import { socialComposeContent } from '@/data/social-compose'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import MetaConnectButton from './meta-connect-button'
import NetworkMark from './network-mark'
import type { SocialAccount } from './social-types'

type WelcomeConnectStepProps = {
  accounts: SocialAccount[]
  connect: { appId: string; configId: string; version: string } | null
  onConnected: () => void
  onNext: () => void
}

/** Step 1: connect Instagram and Facebook (or skip ahead to see the first post anyway). */
export default function WelcomeConnectStep({
  accounts,
  connect,
  onConnected,
  onNext,
}: WelcomeConnectStepProps) {
  // Hooks
  const { welcome } = useCopy(socialComposeContent)
  const setup = useCopy(socialSetupContent)

  // Render logic
  const w = welcome.connect

  return (
    <div className="flex flex-col items-center gap-5 text-center">
      <div className="flex flex-col gap-2">
        <span className="text-caption text-muted-foreground">{w.eyebrow}</span>
        <h1 className="text-page-title text-ink-strong">{w.title}</h1>
        <p className="text-body text-muted-foreground">{w.body}</p>
      </div>
      {accounts.length ? (
        <ul className="flex w-full max-w-[24rem] flex-col gap-2 text-left">
          {accounts.map((a) => (
            <li
              key={a.id}
              className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2"
            >
              <NetworkMark network={a.network} />
              <span className="flex-1 truncate text-body text-foreground">
                {a.username ? `@${a.username}` : a.name}
              </span>
              <CheckIcon className="size-4 text-success" />
            </li>
          ))}
        </ul>
      ) : null}
      {connect ? (
        <MetaConnectButton connect={connect} onConnected={onConnected} />
      ) : (
        <NoticeBar className="text-left">{setup.accounts.meta.notSetUp}</NoticeBar>
      )}
      {accounts.length ? (
        <Button onClick={onNext}>{w.next}</Button>
      ) : (
        <Button variant="ghost" onClick={onNext}>
          {w.later}
        </Button>
      )}
      <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
        {w.ticks.map((t) => (
          <li key={t} className="flex items-center gap-1">
            <CheckIcon className="size-3.5" />
            {t}
          </li>
        ))}
      </ul>
    </div>
  )
}

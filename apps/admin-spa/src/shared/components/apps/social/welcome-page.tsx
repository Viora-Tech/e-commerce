'use client'

import { CheckIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { useState } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import Link from '@/components/layout/link'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import WelcomeConnectStep from './welcome-connect-step'
import WelcomePostStep from './welcome-post-step'
import WelcomeRoutineStep from './welcome-routine-step'

async function loadWelcome() {
  const [accounts, info, settings] = await Promise.all([
    api.social.accounts(),
    api.social.connectInfo(),
    api.social.settings(),
  ])
  return { accounts, info, settings }
}

/**
 * The first-run flow (SS's onboarding, our words): connect accounts, see a finished post made
 * from a real product with an AI caption, then turn on the weekly routine. One centred card,
 * the three steps as pills above it, and a way out under it.
 */
export default function SocialWelcomePage() {
  // Hooks
  const { welcome: w } = useCopy(socialComposeContent)
  const [step, setStep] = useState(0)
  const { data, failed, retry } = useLoad(loadWelcome, [])

  // Render logic
  const home = routes.apps.page('social')

  return (
    <div className="mx-auto flex w-full max-w-[42rem] flex-col items-center gap-5 py-6">
      <ol className="flex flex-wrap items-center justify-center gap-2">
        {w.steps.map((label, i) => (
          <li
            key={label}
            className={cn(
              'flex items-center gap-1.5 rounded-full px-3 py-1 text-caption',
              i < step
                ? 'bg-success-soft text-success'
                : i === step
                  ? 'bg-secondary font-medium text-ink-strong'
                  : 'text-muted-foreground',
            )}
          >
            {i < step ? <CheckIcon className="size-3.5" /> : <span>{i + 1}</span>}
            {label}
          </li>
        ))}
      </ol>
      <div className="w-full rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)] sm:p-8">
        {failed ? (
          <LoadFailedState heading={w.post.making} failed={failed} onRetry={retry} />
        ) : !data ? (
          <DataCardSkeleton fields={2} />
        ) : step === 0 ? (
          <WelcomeConnectStep
            accounts={data.accounts}
            connect={data.info.connect}
            onConnected={retry}
            onNext={() => setStep(1)}
          />
        ) : step === 1 ? (
          <WelcomePostStep
            accounts={data.accounts}
            settings={data.settings}
            onNext={() => setStep(2)}
          />
        ) : (
          <WelcomeRoutineStep accounts={data.accounts} onBack={() => setStep(1)} />
        )}
      </div>
      <Link href={home} className="text-body text-link hover:underline">
        {w.skip}
      </Link>
    </div>
  )
}

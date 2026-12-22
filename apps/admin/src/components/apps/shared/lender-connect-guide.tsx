'use client'

import { ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import AppSetupBar from '@/components/apps/shared/app-setup-bar'
import { appsContent } from '@/data/apps'
import { useCopy } from '@/hooks/use-copy'

type Step = { title: string; body: string }

type LenderConnectGuideProps = {
  /** The app's Connect copy (already in the member's language). */
  copy: {
    steps: { one: Step & { note: string }; two: Step; three: Step }
    signupUrl: string
    openSignup: string
    markSent: string
  }
  done: { one: boolean; two: boolean; three: boolean }
  onOpenSignup: () => void
  onSent: () => void
}

/**
 * The 3-step guide on a lender's Connect page (Snapmint, Velocity) as the app setup bar
 * (Loyalty's layout): the details, what the lender must set up, the form; then the current
 * step's help and its button.
 */
export default function LenderConnectGuide({
  copy,
  done,
  onOpenSignup,
  onSent,
}: LenderConnectGuideProps) {
  // Hooks
  const apps = useCopy(appsContent)

  // Render logic
  const s = copy.steps
  const steps = [
    { id: 'one', label: s.one.title, done: done.one },
    { id: 'two', label: s.two.title, done: done.two },
    { id: 'three', label: s.three.title, done: done.three },
  ]
  const at = (steps.find((x) => !x.done)?.id ?? 'three') as 'one' | 'two' | 'three'

  return (
    <AppSetupBar
      label={apps.setupSteps}
      steps={steps}
      title={s[at].title}
      body={s[at].body}
      note={
        at === 'one' ? <p className="text-caption text-muted-foreground">{s.one.note}</p> : null
      }
      action={
        at === 'one' ? (
          <Button
            key="open"
            variant="outline"
            className="w-fit gap-1.5"
            nativeButton={false}
            render={
              <a href={copy.signupUrl} target="_blank" rel="noreferrer" onClick={onOpenSignup} />
            }
          >
            {copy.openSignup}
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </Button>
        ) : at === 'two' ? (
          <Button key="sent" variant="outline" className="w-fit" onClick={onSent}>
            {copy.markSent}
          </Button>
        ) : null
      }
    />
  )
}

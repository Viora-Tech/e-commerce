/**
 * SOURCE OF TRUTH KEYWORDS: CourierSetupBar
 * WHAT:  a courier's 3-step Connect guide drawn as the app setup bar (Loyalty's layout): the
 *        steps in a row, then the current step's help, its warning or sign-up line, and its button.
 * WHY:   the same words as CourierConnectGuide, for a Connect page inside the app frame.
 * WHERE: ExportCourierConnectPage when `framed` (ShipGlobal).
 */
import { ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import AppSetupBar from './app-setup-bar'
import type { CourierGuideCopy } from './courier-connect-guide'

type CourierSetupBarProps = {
  /** The steps list's accessible name. */
  label: string
  copy: CourierGuideCopy
  openedDashboard: boolean
  onOpenDashboard: () => void
  step2Done: boolean
  step3Done: boolean
}

export default function CourierSetupBar({
  label,
  copy,
  openedDashboard,
  onOpenDashboard,
  step2Done,
  step3Done,
}: CourierSetupBarProps) {
  // Render logic
  const s = copy.steps
  const steps = [
    { id: 'one', label: s.one.title, done: openedDashboard || step2Done },
    { id: 'two', label: s.two.title, done: step2Done },
    { id: 'three', label: s.three.title, done: step3Done },
  ]
  const at = steps.find((x) => !x.done)?.id ?? 'three'
  const current = s[at as 'one' | 'two' | 'three']
  const signUp = (
    <p className="text-caption text-muted-foreground">
      {copy.noAccount}{' '}
      <a
        href={copy.signupUrl}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-foreground underline underline-offset-2"
      >
        {copy.signUp}
      </a>
    </p>
  )

  return (
    <AppSetupBar
      label={label}
      steps={steps}
      title={current.title}
      body={current.body}
      note={
        <>
          {at === 'three' ? null : signUp}
          {/* Always shown: ShipGlobal books real, paid labels from the first test. */}
          {s.two.warning ? (
            <p className="text-caption text-warning-foreground dark:text-warning">
              {s.two.warning}
            </p>
          ) : null}
        </>
      }
      action={
        at === 'three' ? null : (
          <Button
            variant="outline"
            className="w-fit gap-1.5"
            render={
              <a
                href={copy.dashboardUrl}
                target="_blank"
                rel="noreferrer"
                onClick={onOpenDashboard}
              />
            }
          >
            {copy.openDashboard}
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </Button>
        )
      }
    />
  )
}

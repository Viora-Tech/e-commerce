'use client'

import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import type { ReactNode } from 'react'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import PageHeader from '@/components/layout/page-header'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { appsContent } from '@/data/apps'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import type { EmiSettings, EmiSettingsState, EmiView } from './use-emi-settings'

type EmiPageFrameProps = {
  state: EmiSettingsState
  title: string
  summary: string
  /** The page's cards, drawn once the settings are in. */
  main: (form: EmiSettings, view: EmiView) => ReactNode
  /**
   * The right column (the live preview), sticky on wide screens. 27rem: the storefront banner
   * cannot shrink below its "₹X/month" line plus View plans, and overflowed the frame at 24rem.
   */
  aside?: ((form: EmiSettings, view: EmiView) => ReactNode) | undefined
}

/** The status line's tone: live is good news, off is quiet, anything else needs a look. */
const TONE: Partial<Record<EmiView['readiness'], 'success' | 'neutral' | 'warning'>> = {
  ready: 'success',
  off: 'neutral',
}

/** The one thing to tell; Gateways says what each gateway still needs. */
function statusOf(view: EmiView, copy: (typeof emiContent)['status']): string {
  switch (view.readiness) {
    case 'ready':
      return copy.ready
    case 'off':
      return copy.off
    case 'no-provider':
      return copy.noProvider
    default:
      return copy.notReady
  }
}

/**
 * One page of the EMI & offers app inside the app frame (10 Dec 2026, Loyalty's layout): the
 * save bar, the page header, the store-wide status line, then the page's cards with the live
 * preview beside them. Loading and a failed first read are handled here for every page.
 */
export default function EmiPageFrame({ state, title, summary, main, aside }: EmiPageFrameProps) {
  // Hooks
  const copy = useCopy(emiContent)
  const apps = useCopy(appsContent)

  // Early returns
  const { view, form } = state
  if ((!view || !form) && state.loadFailed) {
    return (
      <LoadFailedState size="page" heading={apps.couldNotLoad.settings} onRetry={state.retry} />
    )
  }
  if (!view || !form) return <SectionPageSkeleton cards={4} />

  // Render logic
  return (
    <div className="mx-auto flex w-full max-w-[72rem] flex-col gap-5">
      <SaveBar
        open={state.dirty}
        message={copy.unsaved}
        saveLabel={copy.save}
        discardLabel={copy.discard}
        onSave={state.save}
        onDiscard={state.discard}
        saving={state.busy}
      />
      <PageHeader title={title} summary={summary} />
      <Alert tone={TONE[view.readiness] ?? 'warning'}>
        <AlertDescription>{statusOf(view, copy.status)}</AlertDescription>
      </Alert>
      {aside ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_27rem]">
          <div className="flex min-w-0 flex-col gap-5">{main(form, view)}</div>
          <div className="flex flex-col gap-5 lg:sticky lg:top-20">{aside(form, view)}</div>
        </div>
      ) : (
        <div className="flex flex-col gap-5">{main(form, view)}</div>
      )}
    </div>
  )
}

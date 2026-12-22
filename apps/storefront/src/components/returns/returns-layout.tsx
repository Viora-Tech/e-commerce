import type { ReactNode } from 'react'
import ReturnsProgress from './returns-progress'
import ReturnsRail from './returns-rail'

type ReturnsLayoutProps = {
  step: number
  children: ReactNode
  /** The summary card beside the step on wide screens (steps 3 to 5). */
  aside?: ReactNode
}

/** The page's frame: the rail and the step side by side on desktop, the bars above it on phones. */
export default function ReturnsLayout({ step, children, aside = null }: ReturnsLayoutProps) {
  // Render logic
  return (
    // Without the summary card the frame is only as wide as the rail and the step, so it centres.
    <div
      className={`mx-auto! grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-12 ${aside ? 'max-w-[66rem]' : 'max-w-[50rem]'}`}
    >
      <ReturnsRail step={step} />
      <div className={`grid min-w-0 gap-8 ${aside ? 'xl:grid-cols-[minmax(0,1fr)_18rem]' : ''}`}>
        <div className="flex max-w-[34rem] min-w-0 flex-col gap-5">
          <ReturnsProgress step={step} />
          {children}
        </div>
        {aside ? <div className="hidden xl:block">{aside}</div> : null}
      </div>
    </div>
  )
}

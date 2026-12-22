import { returnsPageContent } from '@/data/returns-page'

type ReturnsProgressProps = {
  /** 1 to 6. */
  step: number
}

const copy = returnsPageContent

/** The phone's six bars under the header (Figma 1418:172); the rail takes over on desktop. */
export default function ReturnsProgress({ step }: ReturnsProgressProps) {
  // Render logic
  return (
    <div
      className="flex gap-1.5 lg:hidden"
      role="progressbar"
      aria-valuemin={1}
      aria-valuemax={copy.steps.length}
      aria-valuenow={step}
      aria-valuetext={copy.steps[step - 1]}
    >
      {copy.steps.map((label, i) => (
        <span
          key={label}
          className={`h-1 flex-1 rounded-full ${i < step ? 'bg-ck-accent' : 'bg-ck-line-strong'}`}
        />
      ))}
    </div>
  )
}

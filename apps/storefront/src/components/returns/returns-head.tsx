import { returnsPageContent } from '@/data/returns-page'
import { ACCOUNT_TITLE } from '@/lib/account-classes'

type ReturnsHeadProps = {
  /** Null: no "Step n of 6" line (the closed notice). */
  step: number | null
  title: string
  body?: string | null
}

const copy = returnsPageContent

/** "Step 3 of 6", the step's question and the line under it. */
export default function ReturnsHead({ step, title, body = null }: ReturnsHeadProps) {
  // Render logic
  return (
    <div className="flex flex-col gap-2">
      {step ? (
        <p className="text-[0.75rem] font-semibold text-ck-accent-lift lg:hidden">
          {copy.stepOf(step, copy.steps.length)}
        </p>
      ) : null}
      <h1 className={`${ACCOUNT_TITLE} lg:text-[2.25rem]!`}>{title}</h1>
      {body ? (
        <p className="max-w-[36rem] text-[0.9375rem] text-ck-muted wrap-anywhere">{body}</p>
      ) : null}
    </div>
  )
}

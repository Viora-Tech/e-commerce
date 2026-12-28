import { customFormContent } from '@/data/custom-form'
import { CK_HEADING } from '@/lib/checkout-classes'

/** One answer for every link that does not open a form. */
export default function NotFound() {
  // Render logic
  const copy = customFormContent.notFound
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 px-4 pb-24 text-center">
      <h1 className={`${CK_HEADING} text-[1.5rem]!`}>{copy.title}</h1>
      <p className="max-w-[24rem] text-ck-muted">{copy.body}</p>
    </main>
  )
}

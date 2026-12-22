import { returnsPageContent } from '@/data/returns-page'
import ReturnsHead from './returns-head'

const copy = returnsPageContent.closed

/** The shop takes no returns, exchanges or claims online: say how to reach it instead. */
export default function ReturnsClosed() {
  // Render logic
  return (
    <div className="mx-auto! flex max-w-[34rem] flex-col gap-4">
      <ReturnsHead step={null} title={copy.title} body={copy.body} />
    </div>
  )
}

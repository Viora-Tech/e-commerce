/** SOURCE OF TRUTH: errorToastArgs, installErrorToast — WHAT: how every `toast.error` in the admin is shown: a long message is split into a short red title (its first sentence) and muted text under it, and an error with a button stays until it is closed / WHY: owner, 31 Dec 2026: a whole paragraph in red was hard to read, and a toast with a button went away before it could be pressed / WHERE: installed once by the admin's toasters (admin-frame, platform-frame, editor-toaster); the look is in packages/ui shadcn/sonner.tsx */
import { type ExternalToast, toast } from 'sonner'

/** Shorter than this, a message is already a title: it stays as it is. */
const SPLIT_FROM_CHARS = 80
/** The first sentence becomes the title only when it is short enough to read as one. */
const TITLE_MAX_CHARS = 90
/** Words with a full stop that do not end a sentence ("Rs. 500", "e.g. Delhivery"). */
const NOT_AN_END = /(?:^|\s)(?:e\.g|i\.e|rs|no|nos|etc|vs|approx|st|dr|mr|mrs|ms|[a-z])\.$/i

type ErrorMessage = Parameters<typeof toast.error>[0]

/**
 * The title and options an error toast is shown with. A string over 80 characters with no
 * description of its own is split after its first sentence (up to 90 characters), the rest going
 * under it as the description; the wording never changes. An error with an action or cancel
 * button is kept until closed (`Infinity`), whatever duration it asked for.
 */
export function errorToastArgs(
  message: ErrorMessage,
  data?: ExternalToast,
): { message: ErrorMessage; data: ExternalToast | undefined } {
  const hasButton = Boolean(data?.action || data?.cancel)
  const kept: ExternalToast | undefined = hasButton ? { ...data, duration: Infinity } : data
  if (typeof message !== 'string' || data?.description != null) return { message, data: kept }
  const text = message.trim()
  if (text.length < SPLIT_FROM_CHARS) return { message, data: kept }
  const end = firstSentenceEnd(text)
  if (end === null) return { message, data: kept }
  return {
    message: text.slice(0, end),
    data: { ...kept, description: text.slice(end).trim() },
  }
}

/** Where the first sentence ends (after its `.`, `!` or `?`), or null when it is too long. */
function firstSentenceEnd(text: string): number | null {
  const ends = /[.!?](?=\s+\S)/g
  for (let m = ends.exec(text); m; m = ends.exec(text)) {
    const end = m.index + 1
    if (end > TITLE_MAX_CHARS) return null
    if (!NOT_AN_END.test(text.slice(0, end))) return end
  }
  return null
}

const INSTALLED = Symbol.for('koomerce.admin.errorToast')

/**
 * Route every `toast.error` through `errorToastArgs`. Sonner's `toast` is one shared object, so
 * the 800-odd calls in the admin keep calling `toast.error(...)` as they are. Safe to call more
 * than once.
 */
export function installErrorToast(): void {
  const shared = toast as typeof toast & { [INSTALLED]?: true }
  if (shared[INSTALLED]) return
  const original = toast.error
  toast.error = (message, data) => {
    const args = errorToastArgs(message, data)
    return original(args.message, args.data)
  }
  shared[INSTALLED] = true
}

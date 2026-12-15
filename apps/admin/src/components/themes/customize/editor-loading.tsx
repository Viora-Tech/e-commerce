'use client'

import { ArrowLeft, RotateCcw, WifiOff } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'
import Link from '@/components/layout/link'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { EDITOR_HELP_URL } from './customize-rail'

type EditorLoadingProps = {
  storeName: string
  /** `failed`: the page could not be loaded in time, or at all. */
  state: 'loading' | 'failed'
  onRetry: () => void
}

/** The Layers skeleton (frame 37): group labels as short bars, rows as 2rem lines. */
const LAYERS: { label: boolean; width: string }[] = [
  { label: true, width: 'w-16' },
  { label: false, width: 'w-11/12' },
  { label: false, width: 'w-3/4' },
  { label: false, width: 'w-full' },
  { label: true, width: 'w-20' },
  { label: false, width: 'w-4/5' },
  { label: false, width: 'w-11/12' },
  { label: true, width: 'w-14' },
  { label: false, width: 'w-2/3' },
]

/** The rail's three icons (Layers, Theme settings, App embeds). */
const RAIL = [0, 1, 2]

/** After this long still loading, offer a reload (frame 37). */
const STILL_MS = 10_000

/**
 * The editor while its first page loads (frame 37): the editor's frame as placeholders (top
 * bar, the three rail icons, the Layers rows with their group labels) around a grey page that
 * pulses softly, no spinner, with the store's name. After 10 s it adds "Still loading… Reload";
 * when the page cannot be loaded it says so, with Try again and help.
 */
export default function EditorLoading({ storeName, state, onRetry }: EditorLoadingProps) {
  // Hooks
  const copy = useCopy(customizeContent.loading)
  const reducedMotion = useReducedMotion()
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    if (state !== 'loading') return
    const timer = window.setTimeout(() => setSlow(true), STILL_MS)
    return () => window.clearTimeout(timer)
  }, [state])

  // Render logic
  const failed = state === 'failed'
  const still = reducedMotion === true || failed

  return (
    <div data-editor-chrome="" className="flex h-svh flex-col bg-sidebar" aria-busy={!failed}>
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card px-4">
        <Bone still={still} className="h-9 w-24 rounded-[0.625rem]" />
        <Bone still={still} className="h-5 w-28" />
        <div className="flex flex-1 justify-center">
          <Bone still={still} className="h-[2.375rem] w-60 rounded-[0.625rem]" />
        </div>
        <Bone still={still} className="h-9 w-28 rounded-[0.625rem]" />
        <Bone still={still} className="h-9 w-20 rounded-[0.625rem]" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-14 shrink-0 flex-col items-center gap-2 border-r border-border bg-card py-3">
          {RAIL.map((i) => (
            <Bone key={i} still={still} className="size-8 rounded-lg" />
          ))}
        </div>
        <div className="hidden w-[19rem] shrink-0 flex-col gap-1 border-r border-border bg-card p-3 md:flex">
          {LAYERS.map((row, i) =>
            row.label ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed skeleton list
              <Bone key={i} still={still} className={cn('mt-2 h-2.5 first:mt-0', row.width)} />
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed skeleton list
              <div key={i} className="flex h-8 items-center">
                <Bone still={still} className={cn('h-4', row.width)} />
              </div>
            ),
          )}
        </div>
        <main className="relative flex min-w-0 flex-1 justify-center bg-muted px-6 pt-8">
          <motion.div
            aria-hidden
            className="h-full w-full max-w-[72rem] rounded-t-[0.625rem] bg-foreground/[0.06]"
            initial={false}
            animate={still ? { opacity: 1 } : { opacity: [1, 0.55, 1] }}
            transition={
              still
                ? { duration: 0 }
                : { duration: 2, ease: 'easeInOut', repeat: Number.POSITIVE_INFINITY }
            }
          />
          {failed ? (
            <div className="absolute inset-0 flex items-center justify-center bg-background/60 p-6 backdrop-blur-[2px]">
              <div
                role="alert"
                className="flex w-full max-w-sm flex-col items-center gap-3 rounded-xl border border-border bg-card p-6 text-center shadow-popover"
              >
                <span className="flex size-10 items-center justify-center rounded-full bg-danger-soft text-danger">
                  <WifiOff aria-hidden className="size-5" />
                </span>
                <h1 className="text-base leading-6 font-semibold text-foreground">
                  {copy.failedTitle}
                </h1>
                <p className="text-sm text-muted-foreground">{copy.failedBody}</p>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                  <Button onClick={onRetry}>
                    <RotateCcw aria-hidden="true" />
                    {copy.retry}
                  </Button>
                  <Button
                    variant="outline"
                    nativeButton={false}
                    render={<a href={EDITOR_HELP_URL} target="_blank" rel="noreferrer" />}
                  >
                    {copy.help}
                  </Button>
                </div>
                <Link
                  href={routes.onlineStore.themes()}
                  className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <ArrowLeft aria-hidden className="size-3.5" />
                  {copy.back}
                </Link>
              </div>
            </div>
          ) : (
            <p
              role="status"
              className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium whitespace-nowrap text-muted-foreground shadow-card"
            >
              {slow ? copy.still : copy.message(storeName)}
              {slow ? (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="font-medium text-foreground underline underline-offset-2 hover:text-link"
                >
                  {copy.reload}
                </button>
              ) : null}
            </p>
          )}
        </main>
      </div>
    </div>
  )
}

/** One placeholder shape, with a soft light sweeping across it unless `still`. */
function Bone({ className, still }: { className?: string; still: boolean }) {
  // Render logic
  return (
    <span
      aria-hidden
      className={cn('relative block overflow-hidden rounded-md bg-muted', className)}
    >
      {still ? null : (
        <motion.span
          className="absolute inset-0 bg-gradient-to-r from-transparent via-card/80 to-transparent dark:via-foreground/[0.06]"
          initial={{ x: '-100%' }}
          animate={{ x: '100%' }}
          transition={{ duration: 1.4, ease: 'easeInOut', repeat: Number.POSITIVE_INFINITY }}
        />
      )}
    </span>
  )
}

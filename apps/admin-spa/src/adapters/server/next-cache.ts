/**
 * `next/cache` for the SPA. A server action that drops Next's cached renders (`revalidatePath`)
 * has nothing to drop here: SPA pages re-read on the next visit, and `router.refresh()` re-runs
 * the loaders. `unstable_cache` just runs the function.
 */
export function revalidatePath(_path: string, _type?: 'layout' | 'page'): void {}

export function revalidateTag(_tag: string): void {}

export function unstable_cache<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  return fn
}

export function unstable_noStore(): void {}

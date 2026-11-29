import { useEffect, useState } from 'react'
import { api } from '@/lib/api-client'
import type { FileTab } from './file-meta'

export type MediaListResult = Awaited<ReturnType<typeof api.media.list>>
export type MediaListItem = MediaListResult['items'][number]
export type MediaListInput = Parameters<typeof api.media.list>[0]

export type FileCounts = { all: number; image: number; video: number; document: number }

/** One of the list input's optional fields, without its `undefined`. */
type ApiField<K extends keyof NonNullable<MediaListInput>> = Exclude<
  NonNullable<MediaListInput>[K],
  undefined
>

/** What the library lists: the page's URL state, as the API reads it. */
export type MediaListQuery = {
  page: number
  perPage: number
  query: string
  type: FileTab | null
  folder: string | null
  sort: ApiField<'sort'> | null
  size: ApiField<'size'> | null
  used: ApiField<'used'> | null
  alt: ApiField<'alt'> | null
}

/** A `?folder=` value that can name a folder; anything else lists every file. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** How often the page re-reads while a file on it is still being optimised. */
const OPTIMISING_POLL_MS = 5_000

export function fetchMedia(q: MediaListQuery) {
  return api.media.list({
    page: q.page,
    perPage: q.perPage,
    search: q.query || undefined,
    fileType: q.type ?? undefined,
    folderId: q.folder && UUID.test(q.folder) ? q.folder : undefined,
    sort: q.sort ?? undefined,
    size: q.size ?? undefined,
    used: q.used ?? undefined,
    alt: q.alt ?? undefined,
  })
}

async function fetchCounts(): Promise<{ counts: FileCounts; usedBytes: number }> {
  const usage = await api.media.usage()
  return {
    counts: {
      all: usage.files,
      image: usage.image.files,
      video: usage.video.files,
      document: usage.document.files,
    },
    usedBytes: usage.totalBytes,
  }
}

const keyOf = (q: MediaListQuery) => JSON.stringify(q)

/**
 * The Files list's data: the server's first page, then a read on every change of the URL state,
 * a re-read every 5 s while a file is still optimising, and the store-wide counts. `reload` asks
 * again after an upload, a delete or an edit.
 */
export function useMediaLibraryData(
  q: MediaListQuery,
  initial: {
    query: MediaListQuery
    result: MediaListResult
    counts: FileCounts
    usedBytes: number
  },
) {
  const [items, setItems] = useState<MediaListItem[]>(initial.result.items)
  const [total, setTotal] = useState(initial.result.total)
  const [counts, setCounts] = useState(initial.counts)
  const [usedBytes, setUsedBytes] = useState(initial.usedBytes)
  /* A failed read shows "Could not load files" with Try again in the card, not the old page. */
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const key = keyOf(q)
  const initialKey = keyOf(initial.query)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for every field of `q`
  useEffect(() => {
    if (key === initialKey && attempt === 0) return
    let cancelled = false
    setFailed(false)
    setLoading(true)
    fetchMedia(q)
      .then((r) => {
        if (cancelled) return
        setItems(r.items)
        setTotal(r.total)
      })
      .catch(() => !cancelled && setFailed(true))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [key, initialKey, attempt])

  /* A fresh image shows at once marked "Optimising"; re-read until the worker is done, so its
     row switches to the small optimised copy without a reload (each read re-arms this). */
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for every field of `q`
  useEffect(() => {
    if (!items.some((i) => i.status === 'processing')) return
    const timer = setTimeout(() => {
      fetchMedia(q)
        .then((r) => {
          setItems(r.items)
          setTotal(r.total)
        })
        .catch(() => {})
    }, OPTIMISING_POLL_MS)
    return () => clearTimeout(timer)
  }, [items, key])

  const reloadCounts = () =>
    fetchCounts()
      .then((r) => {
        setCounts(r.counts)
        setUsedBytes(r.usedBytes)
      })
      .catch(() => {})

  /** Reads the list (and the counts) again. */
  const reload = () => {
    setAttempt((n) => n + 1)
    void reloadCounts()
  }

  return {
    items,
    setItems,
    total,
    setTotal,
    counts,
    usedBytes,
    failed,
    loading,
    reload,
    reloadCounts,
    retry: () => setAttempt((n) => n + 1),
  }
}

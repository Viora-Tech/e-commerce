import { siteConfig } from '@commerce/config/site'
import type { Metadata } from 'next'
import { FILE_TABS, type FileTab } from '@/components/media/file-meta'
import { ALT_FILTERS, SIZE_FILTERS, USED_FILTERS } from '@/components/media/media-file-filters'
import MediaLibrary from '@/components/media/media-library'
import { appRouter, call, serverContext } from '@/lib/api'
import type { SearchParams } from '@/lib/list-query'

export const metadata: Metadata = { title: 'Files' }

type Props = { searchParams: Promise<SearchParams> }

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

const SORTS = ['newest', 'oldest', 'name', 'nameDesc', 'size', 'smallest'] as const

/** A URL value narrowed to one of `list`, else null. */
function oneOf<T extends string>(list: readonly T[], value: string | undefined): T | null {
  return list.find((v) => v === value) ?? null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function Page({ searchParams }: Props) {
  const sp = await searchParams
  const parsed = Number.parseInt(first(sp.page) ?? '', 10)
  const page = Number.isFinite(parsed) && parsed > 0 ? parsed : 1
  const rawPer = Number.parseInt(first(sp.perPage) ?? '', 10)
  const options: readonly number[] = siteConfig.ui.rowsPerPage.options
  const perPage = options.includes(rawPer) ? rawPer : siteConfig.ui.rowsPerPage.default
  const query = first(sp.query) ?? ''
  const rawType = first(sp.type)
  const type: FileTab | null = FILE_TABS.find((t) => t === rawType) ?? null
  /* The folder being browsed (#91); anything that is not an id shows every file. */
  const rawFolder = first(sp.folder) ?? ''
  const folder = UUID.test(rawFolder) ? rawFolder : null
  const sort = oneOf(SORTS, first(sp.sort))
  const size = oneOf(SIZE_FILTERS, first(sp.size))
  const used = oneOf(USED_FILTERS, first(sp.used))
  const alt = oneOf(ALT_FILTERS, first(sp.alt))
  const context = await serverContext()
  const [result, usage] = await Promise.all([
    call(
      appRouter.media.list,
      {
        page,
        perPage,
        search: query || undefined,
        fileType: type ?? undefined,
        folderId: folder ?? undefined,
        sort: sort ?? undefined,
        size: size ?? undefined,
        used: used ?? undefined,
        alt: alt ?? undefined,
      },
      { context },
    ),
    call(appRouter.media.usage, undefined, { context }),
  ])
  return (
    <MediaLibrary
      initial={{
        query: { page, perPage, query, type, folder, sort, size, used, alt },
        result,
        counts: {
          all: usage.files,
          image: usage.image.files,
          video: usage.video.files,
          document: usage.document.files,
        },
        usedBytes: usage.totalBytes,
      }}
    />
  )
}

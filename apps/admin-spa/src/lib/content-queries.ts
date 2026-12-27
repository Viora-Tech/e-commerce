/**
 * What the Content pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/content/**), as React-free query options.
 */
import { siteConfig } from '@commerce/config/site'
import { FILE_TABS, type FileTab } from '@/components/media/file-meta'
import { ALT_FILTERS, SIZE_FILTERS, USED_FILTERS } from '@/components/media/media-file-filters'
import { ARTICLE_TABS } from '@/data/blog'
import { api } from '@/lib/api-client'
import { parseListQuery, type SearchParams } from '@/lib/list-query'
import { storefrontOrigin } from '@/lib/storefront-origin'
import { orGone } from './load-guards'
import { queryKeys } from './query-keys'

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

/** A URL value narrowed to one of `list`, else null. */
function oneOf<T extends string>(list: readonly T[], value: string | undefined): T | null {
  return list.find((v) => v === value) ?? null
}

/** The rows-per-page choice in the address, or the store default. */
function perPageOf(raw: string | undefined): number {
  const n = Number.parseInt(String(raw), 10)
  const options: readonly number[] = siteConfig.ui.rowsPerPage.options
  return options.includes(n) ? n : siteConfig.ui.rowsPerPage.default
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A card's facts are optional: a member without that permission just sees no count. */
const orNull = <T>(p: Promise<T>) => p.catch(() => null)

/** Content home: one fact per card. */
export function contentHubQuery() {
  return {
    queryKey: queryKeys.content.hub,
    queryFn: async () => {
      const [files, types, menus, counts] = await Promise.all([
        orNull(api.media.list({ page: 1, perPage: 1 })),
        orNull(api.metaobjects.definitions(undefined)),
        orNull(api.navigation.list(undefined)),
        orNull(api.blog.counts(undefined)),
      ])
      return {
        files: files ? { total: files.total } : null,
        contentTypes: types ? { names: types.map((d) => d.name) } : null,
        menus: menus ? { names: menus.map((m) => m.title) } : null,
        blogPosts: counts ? { posts: counts.all, drafts: counts.draft } : null,
      }
    },
  }
}

/** Blog posts: the first page for the address the list opened on, and the filters' data. */
export function blogListQuery(search: SearchParams) {
  const query = parseListQuery(search, ARTICLE_TABS)
  const perPage = perPageOf(first(search.perPage))
  const input = {
    page: query.page,
    perPage,
    query: query.query || undefined,
    status: query.status ?? ('all' as const),
  }
  return {
    queryKey: queryKeys.content.blogList(input),
    queryFn: async () => {
      const [blogs, result, counts, tags, authors, origin] = await Promise.all([
        api.blog.blogs(undefined),
        api.blog.list(input),
        api.blog.counts(undefined),
        api.blog.tags(undefined),
        api.blog.authors(undefined),
        storefrontOrigin(),
      ])
      return { initial: { query, perPage, result, counts, blogs, tags, authors }, origin }
    },
  }
}

/** One blog post (null when missing) or a new one, with the blogs, tags and default author. */
export function blogPostQuery(id: string | null) {
  return {
    queryKey: queryKeys.content.blogPost(id),
    queryFn: async () => {
      const [article, blogs, tags, defaults, origin] = await Promise.all([
        // As the Next page: any failure reads as "not found".
        id ? api.blog.get({ id }).catch(() => null) : Promise.resolve(null),
        api.blog.blogs(undefined),
        api.blog.tags(undefined),
        id ? Promise.resolve(null) : api.blog.defaults(undefined),
        storefrontOrigin(),
      ])
      return { article, blogs, tags, defaults, origin }
    },
  }
}

/** The blogs, for Manage blogs. */
export function blogsQuery() {
  return { queryKey: queryKeys.content.blogs, queryFn: () => api.blog.blogs(undefined) }
}

/** Files: the first page for the address the library opened on, and the usage counts. */
export function filesQuery(search: SearchParams) {
  const parsed = Number.parseInt(first(search.page) ?? '', 10)
  const page = Number.isFinite(parsed) && parsed > 0 ? parsed : 1
  const perPage = perPageOf(first(search.perPage))
  const query = first(search.query) ?? ''
  const type: FileTab | null = oneOf(FILE_TABS, first(search.type))
  // The folder being browsed (#91); anything that is not an id shows every file.
  const rawFolder = first(search.folder) ?? ''
  const folder = UUID.test(rawFolder) ? rawFolder : null
  const sort = oneOf(
    ['newest', 'oldest', 'name', 'nameDesc', 'size', 'smallest'],
    first(search.sort),
  )
  const size = oneOf(SIZE_FILTERS, first(search.size))
  const used = oneOf(USED_FILTERS, first(search.used))
  const alt = oneOf(ALT_FILTERS, first(search.alt))
  const parsedQuery = { page, perPage, query, type, folder, sort, size, used, alt }
  return {
    queryKey: queryKeys.content.files(parsedQuery),
    queryFn: async () => {
      const [result, usage] = await Promise.all([
        api.media.list({
          page,
          perPage,
          search: query || undefined,
          fileType: type ?? undefined,
          folderId: folder ?? undefined,
          sort: sort ?? undefined,
          size: size ?? undefined,
          used: used ?? undefined,
          alt: alt ?? undefined,
        }),
        api.media.usage(undefined),
      ])
      return {
        query: parsedQuery,
        result,
        counts: {
          all: usage.files,
          image: usage.image.files,
          video: usage.video.files,
          document: usage.document.files,
        },
        usedBytes: usage.totalBytes,
      }
    },
  }
}

/** The file filter a file page keeps from the library (`?query=&type=`). */
export function fileFilter(search: SearchParams) {
  const query = first(search.query)?.trim() || null
  const type = oneOf(FILE_TABS, first(search.type))
  return { query, type }
}

/** One file (null when missing), where it is used and its neighbours under the filter. */
export function fileQuery(id: string, filter: ReturnType<typeof fileFilter>) {
  return {
    queryKey: queryKeys.content.file(id, filter),
    queryFn: async () => {
      // A missing file, another store's, or an id that is not one at all.
      const file = await api.media.get({ id }).catch(orGone)
      if (!file) return null
      const [usedIn, neighbours] = await Promise.all([
        api.media.usedIn({ id }),
        api.media.neighbours({
          id,
          search: filter.query ?? undefined,
          fileType: filter.type ?? undefined,
        }),
      ])
      return { file, usedIn, neighbours }
    },
  }
}

/** What the uploads take up. */
export function storageQuery() {
  return { queryKey: queryKeys.content.storage, queryFn: () => api.media.usage(undefined) }
}

/** Menus, the menu settings and the live theme's placements. */
export function menusQuery() {
  return {
    queryKey: queryKeys.content.menus,
    queryFn: async () => {
      const [menus, settings, themePlacements] = await Promise.all([
        api.navigation.list(undefined),
        api.navigation.settings(undefined),
        api.navigation.themePlacements(undefined),
      ])
      return { menus, settings, themePlacements }
    },
  }
}

/** One menu (null when missing or a malformed id) with the settings and placements. */
export function menuQuery(id: string) {
  return {
    queryKey: queryKeys.content.menu(id),
    queryFn: async () => {
      const [menu, settings, themePlacements] = await Promise.all([
        api.navigation.get({ id }).catch(orGone),
        api.navigation.settings(undefined),
        api.navigation.themePlacements(undefined),
      ])
      return menu ? { menu, settings, themePlacements } : null
    },
  }
}

/** URL redirects: the first page, newest first. */
export function redirectsQuery() {
  return {
    queryKey: queryKeys.content.redirects,
    queryFn: () =>
      api.redirects.list({
        page: 1,
        perPage: siteConfig.ui.rowsPerPage.default,
        sort: 'newest',
      }),
  }
}

/** Every content type (metaobject definition). */
export function definitionsQuery() {
  return {
    queryKey: queryKeys.content.definitions,
    queryFn: () => api.metaobjects.definitions(undefined),
  }
}

/** One content type by its type key, null when there is none. */
export function definitionQuery(type: string) {
  return {
    queryKey: queryKeys.content.definition(type),
    queryFn: async () => (await api.metaobjects.definition({ type }).catch(() => null)) ?? null,
  }
}

/** A content type's first page of entries; null when the type is missing. */
export function entriesQuery(type: string) {
  return {
    queryKey: queryKeys.content.entries(type),
    queryFn: async () => {
      const definition = await api.metaobjects.definition({ type }).catch(() => null)
      if (!definition) return null
      const initial = await api.metaobjects.entries({
        definitionId: definition.id,
        page: 1,
        perPage: siteConfig.ui.rowsPerPage.default,
      })
      return { definition, initial }
    },
  }
}

/** One entry of a content type; null when either is missing or they do not belong together. */
export function entryQuery(type: string, id: string) {
  return {
    queryKey: queryKeys.content.entry(type, id),
    queryFn: async () => {
      if (!UUID.test(id)) return null
      const [definition, entry] = await Promise.all([
        api.metaobjects.definition({ type }).catch(() => null),
        api.metaobjects.entry({ id }).catch(() => null),
      ])
      if (!definition || !entry || entry.definitionId !== definition.id) return null
      return { definition, entry }
    },
  }
}

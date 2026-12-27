/**
 * Runs a Next server page in the browser, in the route's loader: the page function (and its
 * layouts) are called with the same `params` and `searchParams` Next would pass, their server
 * reads go through the SPA's `@/lib/api` adapter (one oRPC call each over `/api/rpc`), and the
 * React tree they return is what the route renders. `redirect()` and `notFound()` inside them
 * throw the router's own redirect and not-found. Their tab title comes from `metadata` or
 * `generateMetadata`, as in Next. No React import: the tree is built by the page itself.
 */
import type { ReactNode } from 'react'
import { clearServerComponents } from './server-component'

type NextProps = {
  params: Promise<Record<string, string | string[] | undefined>>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/** Next's `Metadata.title`: a string, or `{ absolute }` / `{ default, template }`. */
type Title = unknown

/** What a page or layout returns: a tree, or nothing when it only redirects. */
type Rendered = ReactNode | Promise<ReactNode> | void | Promise<void>

/** Any Next page: each types its own `params` and `searchParams`, so the props stay loose here. */
type PageModule = {
  // biome-ignore lint/suspicious/noExplicitAny: every page declares its own props shape.
  default: (props: any) => Rendered
  metadata?: { title?: Title }
  // biome-ignore lint/suspicious/noExplicitAny: as above.
  generateMetadata?: (props: any) => Promise<{ title?: Title }>
}

type LayoutModule = {
  // biome-ignore lint/suspicious/noExplicitAny: as above.
  default: (props: any) => Rendered
}

type ServerPageOptions = {
  /** The page module, loaded on first visit (its own chunk). */
  page: () => Promise<PageModule>
  /** Its Next layouts below the admin shell, outermost first. */
  layouts?: (() => Promise<LayoutModule>)[]
  /** A catch-all segment's Next name (`[[...path]]` → `path`), filled from the splat. */
  splat?: string
}

export type ServerPageData = { element: ReactNode; title: string | undefined }

/** The tab title a Next `Metadata.title` means. */
function titleText(title: Title): string | undefined {
  if (!title) return undefined
  if (typeof title === 'string') return title
  const t = title as { absolute?: string; default?: string }
  return t.absolute ?? t.default
}

/** The router's params in Next's shape: the splat becomes the catch-all's segment list. */
function nextParams(params: Record<string, string>, splat: string | undefined) {
  const out: Record<string, string | string[] | undefined> = {}
  for (const [key, value] of Object.entries(params)) {
    if (key === '_splat' || key === '*') continue
    out[key] = decodeURIComponent(value)
  }
  if (splat) {
    const rest = params._splat ?? ''
    out[splat] = rest ? rest.split('/').map(decodeURIComponent) : undefined
  }
  return out
}

/** The route options that run the page: `loader` and `head`. */
export function serverPage(options: ServerPageOptions) {
  return {
    loader: async ({
      params,
      location,
    }: {
      params: Record<string, string>
      location: { search: unknown }
    }): Promise<ServerPageData> => {
      // The page's nested async server components read afresh for this load.
      clearServerComponents()
      const props: NextProps = {
        params: Promise.resolve(nextParams(params, options.splat)),
        searchParams: Promise.resolve(location.search as Record<string, string | string[]>),
      }
      const [mod, layouts] = await Promise.all([
        options.page(),
        Promise.all((options.layouts ?? []).map((load) => load())),
      ])
      const [page, meta] = await Promise.all([
        mod.default(props),
        mod.generateMetadata ? mod.generateMetadata(props).catch(() => null) : mod.metadata,
      ])
      let element = (page ?? null) as ReactNode
      for (const layout of [...layouts].reverse()) {
        element = ((await layout.default({ ...props, children: element })) ?? null) as ReactNode
      }
      return { element, title: titleText(meta?.title) }
    },
    head: ({ loaderData }: { loaderData?: ServerPageData }) => ({
      meta: loaderData?.title ? [{ title: loaderData.title }] : [],
    }),
  }
}

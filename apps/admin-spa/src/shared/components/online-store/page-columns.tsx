import { POLICY_TYPES } from '@commerce/core/policies'
import { type RichTextValue, richTextToPlainText } from '@commerce/richtext'
import StatusChip from '@/components/layout/status-chip'
import type { ResourceColumnSpec } from '@/components/table/resource-table'
import type { pagesListContent } from '@/data/content'
import type { useFormat } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'

export type PageItem = Awaited<ReturnType<typeof api.pages.list>>[number]

type PagesCopy = typeof pagesListContent

/** The page's address on the storefront: the home page is `/`. */
export const pageUrl = (handle: string) => (handle === 'home' ? '/' : `/pages/${handle}`)

/** "landing-page" becomes "Landing page"; no suffix is the theme's default template. */
const templateName = (suffix: string | null, fallback: string) => {
  if (!suffix) return fallback
  const words = suffix.replace(/-/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The page's text on one line, as Shopify's Content column; the title when it has none. */
export const pageExcerpt = (p: Pick<PageItem, 'title' | 'body'>): string =>
  richTextToPlainText(p.body as RichTextValue | null).replace(/\s+/g, ' ') || p.title

/**
 * The Pages list's columns, as Shopify's: Title, Visibility, Content and Updated (newest first);
 * our Template column is hidden until the columns menu shows it. Shared by the list and its
 * loading skeleton so the header and widths match. `copy` is the member's language.
 */
export function pageColumns(
  copy: PagesCopy,
  fmt: ReturnType<typeof useFormat>,
): ResourceColumnSpec<PageItem>[] {
  return [
    {
      id: 'title',
      title: copy.columns.title,
      align: 'start',
      sortValue: (p) => p.title,
      hideable: false,
      render: (p) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-ink-strong">{p.title}</span>
          {/* Policies sat among the store's own pages unmarked (audit #133). */}
          {(POLICY_TYPES as readonly string[]).includes(p.handle) ? (
            <StatusChip tone="neutral" dot={false}>
              {copy.policy}
            </StatusChip>
          ) : null}
        </span>
      ),
    },
    {
      id: 'visibility',
      title: copy.columns.visibility,
      align: 'start',
      sortValue: (p) => (p.publishedAt ? 1 : 0),
      render: (p) => (
        <StatusChip tone={p.publishedAt ? 'success' : 'neutral'} dot={false}>
          {p.publishedAt ? copy.visibility.live : copy.visibility.hidden}
        </StatusChip>
      ),
    },
    {
      id: 'content',
      title: copy.columns.content,
      align: 'start',
      sortValue: (p) => pageExcerpt(p),
      render: (p) => (
        <span className="block max-w-[22rem] truncate text-muted-foreground">{pageExcerpt(p)}</span>
      ),
    },
    {
      id: 'template',
      title: copy.columns.template,
      align: 'start',
      sortValue: (p) => p.templateSuffix ?? '',
      render: (p) => templateName(p.templateSuffix, copy.template.default),
    },
    {
      id: 'updated',
      title: copy.columns.updated,
      align: 'end',
      sortValue: (p) => new Date(p.updatedAt),
      render: (p) => <span title={fmt.dateTime(p.updatedAt)}>{fmt.dateTime(p.updatedAt)}</span>,
    },
  ]
}

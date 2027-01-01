'use client'

import { siteConfig } from '@commerce/config/site'
import { FileEdit } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Kbd } from '@commerce/ui/shadcn/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'
import ArticleBulkActions from '@/components/blog/article-bulk-actions'
import { articleColumns } from '@/components/blog/article-columns'
import ArticleRowMenu from '@/components/blog/article-row-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { appliedFromGroups } from '@/components/table/filter-panel'
import ResourceTable from '@/components/table/resource-table'
import ViewSelect from '@/components/table/view-select'
import { ARTICLE_TABS, type ArticleTab, blogListContent } from '@/data/blog'
import { filterPanelContent } from '@/data/filter-panel'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import {
  BLOG_POST_FILTER_PARAMS,
  type BlogPostFilters,
  blogPostFilterGroups,
  blogPostFilterInput,
  CLEAR_BLOG_POST_FILTERS,
  hasBlogPostFilters,
} from '@/lib/blog-post-list-filters'
import { type ListQuery, sameListQuery } from '@/lib/list-query'
import { usePrimaryAction } from '@/lib/primary-action'
import { routes } from '@/lib/routes'

type ListResult = Awaited<ReturnType<typeof api.blog.list>>
type Counts = Awaited<ReturnType<typeof api.blog.counts>>
type Blogs = Awaited<ReturnType<typeof api.blog.blogs>>

/** First page rendered on the server so the table never paints empty. */
type BlogPostsInitial = {
  query: ListQuery<ArticleTab>
  perPage: number
  result: ListResult
  counts: Counts
  blogs: Blogs
  tags: string[]
  authors: string[]
}

type Query = BlogPostFilters & {
  page: number
  perPage: number
  query: string
  status: ArticleTab | null
}

type BlogPostsPageProps = { initial: BlogPostsInitial; storefrontOrigin: string }

type Pending = { ids: string[]; clear: () => void }

function listInput(q: Query) {
  return {
    page: q.page,
    perPage: q.perPage,
    query: q.query || undefined,
    status: q.status ?? ('all' as const),
    ...blogPostFilterInput(q),
  }
}

function BlogPostsContent({ initial, storefrontOrigin }: BlogPostsPageProps) {
  // Hooks
  const copy = useCopy(blogListContent)
  const panelCopy = useCopy(filterPanelContent)
  const fmt = useFormat()
  usePrimaryAction(routes.content.newBlogPost())
  const [q, setQ] = useQueryStates(
    {
      query: parseAsString.withDefault(''),
      page: parseAsInteger.withDefault(1),
      perPage: parseAsInteger.withDefault(siteConfig.ui.rowsPerPage.default),
      status: parseAsStringLiteral(ARTICLE_TABS),
      ...BLOG_POST_FILTER_PARAMS,
    },
    { shallow: true },
  )
  const [result, setResult] = useState(initial.result)
  const [counts, setCounts] = useState(initial.counts)
  const [loading, setLoading] = useState(false)
  /* A failed read shows "Could not load blog posts" with Try again in the table. */
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<Pending | null>(null)

  useEffect(() => {
    const same =
      sameListQuery({ page: q.page, query: q.query, status: q.status }, initial.query) &&
      q.perPage === initial.perPage
    if (same && !hasBlogPostFilters(q)) {
      setResult(initial.result)
      return
    }
    let cancelled = false
    setLoading(true)
    setFailed(false)
    api.blog
      .list(listInput(q))
      .then((r) => !cancelled && setResult(r))
      .catch(() => !cancelled && setFailed(true))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [q, initial.query, initial.perPage, initial.result])

  // Helpers
  const refresh = async () => {
    const [r, c] = await Promise.all([api.blog.list(listInput(q)), api.blog.counts()])
    setResult(r)
    setCounts(c)
  }

  const runBulk = async (
    { ids, clear }: Pending,
    action: (ids: string[]) => Promise<unknown>,
    message: string,
  ) => {
    setBusy(true)
    try {
      await action(ids)
      toast.success(message)
      clear()
      await refresh().catch(() => setFailed(true))
    } catch (err) {
      toast.error(errorText(err, copy.bulk.failed))
    } finally {
      setBusy(false)
    }
  }

  // Event handlers
  /* Try again on a failed read: the rows and counts are read again in place. */
  const handleRetry = () => {
    setFailed(false)
    setLoading(true)
    refresh()
      .catch(() => setFailed(true))
      .finally(() => setLoading(false))
  }
  /* After a row action: a failed re-read lands in the table too. */
  const handleChanged = () => refresh().catch(() => setFailed(true))

  const handleConfirmDelete = () => {
    if (!deleting) return
    setDeleting(null)
    void runBulk(
      deleting,
      (ids) => api.blog.delete({ ids }),
      copy.bulk.deleted(deleting.ids.length),
    )
  }

  // Render logic
  const groups = blogPostFilterGroups(q, copy.filters, panelCopy, initial, (patch) =>
    setQ({ ...patch, page: 1 }),
  )
  const applied = appliedFromGroups(groups, panelCopy)
  const filtered = applied.length > 0 || q.query.length > 0

  return (
    <PageBody>
      <MarketsTopBar
        section={{ label: copy.heading, href: routes.content.blogPosts(), icon: FileEdit }}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link href={routes.content.blogs()} />}
            >
              {copy.manageBlogs}
            </Button>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="sm"
                    nativeButton={false}
                    render={<Link href={routes.content.newBlogPost()} />}
                  >
                    {copy.add}
                  </Button>
                }
              />
              <TooltipContent>
                {copy.add} <Kbd>N</Kbd>
              </TooltipContent>
            </Tooltip>
          </>
        }
      />
      <ResourceTable
        fill
        resourceName={copy.resource}
        columns={articleColumns(copy, fmt)}
        items={result.rows}
        getId={(a) => a.id}
        href={(a) => routes.content.blogPost(a.id)}
        rowActions={(a) => (
          <ArticleRowMenu
            article={a}
            storefrontOrigin={storefrontOrigin}
            onChanged={handleChanged}
          />
        )}
        loading={loading}
        error={failed ? { heading: copy.loadFailed, onRetry: handleRetry } : undefined}
        query={q.query}
        onQueryChange={(query) => setQ({ query, page: 1 }, { history: 'replace' })}
        onClearAll={() => setQ({ ...CLEAR_BLOG_POST_FILTERS, query: '', status: null, page: 1 })}
        filterGroups={groups}
        views={
          <ViewSelect
            value={q.status}
            onChange={(status) => setQ({ status, page: 1 })}
            options={[
              { value: null, label: copy.tabs.all, count: counts.all },
              ...ARTICLE_TABS.map((s) => ({ value: s, label: copy.tabs[s], count: counts[s] })),
            ]}
          />
        }
        page={q.page}
        perPage={q.perPage}
        total={result.total}
        onPageChange={(page) => setQ({ page })}
        onPerPageChange={(perPage) => setQ({ perPage, page: 1 })}
        bulkActions={(ids, clear) => (
          <ArticleBulkActions
            busy={busy}
            onPublish={() =>
              runBulk(
                { ids, clear },
                (x) => api.blog.publish({ ids: x }),
                copy.bulk.published(ids.length),
              )
            }
            onUnpublish={() =>
              runBulk(
                { ids, clear },
                (x) => api.blog.unpublish({ ids: x }),
                copy.bulk.unpublished(ids.length),
              )
            }
            onDelete={() => setDeleting({ ids, clear })}
          />
        )}
        empty={
          filtered
            ? copy.noResults
            : {
                heading: copy.empty.heading,
                body: copy.empty.body,
                action: (
                  <Button
                    nativeButton={false}
                    render={<Link href={routes.content.newBlogPost()} />}
                  >
                    {copy.add}
                  </Button>
                ),
              }
        }
      />

      <ConfirmDialog
        tone="destructive"
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={copy.bulk.confirmDelete.title(deleting?.ids.length ?? 0)}
        body={copy.bulk.confirmDelete.body}
        confirmLabel={copy.bulk.confirmDelete.confirm}
        cancelLabel={copy.bulk.confirmDelete.cancel}
        busy={busy}
        onConfirm={handleConfirmDelete}
      />
    </PageBody>
  )
}

export default function BlogPostsPage({ initial, storefrontOrigin }: BlogPostsPageProps) {
  return (
    <Suspense>
      <BlogPostsContent initial={initial} storefrontOrigin={storefrontOrigin} />
    </Suspense>
  )
}

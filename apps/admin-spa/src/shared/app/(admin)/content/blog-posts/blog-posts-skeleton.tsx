'use client'

import { siteConfig } from '@commerce/config/site'
import { FileEdit } from '@commerce/ui/icons'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { articleColumns } from '@/components/blog/article-columns'
import PageBody from '@/components/layout/page-body'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import ResourceTable from '@/components/table/resource-table'
import ViewSelect from '@/components/table/view-select'
import { blogListContent } from '@/data/blog'
import { filterPanelContent } from '@/data/filter-panel'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { blogPostFilterGroups, NO_BLOG_POST_FILTERS } from '@/lib/blog-post-list-filters'
import { routes } from '@/lib/routes'

const NO_FACETS = { blogs: [], tags: [], authors: [] }

function noop() {}

/**
 * Blog posts while the route loads: the real "Blog posts" bar, stand-ins for its two buttons and the real
 * ResourceTable in its loading state with the post columns, view select and filter button.
 */
export default function BlogPostsSkeleton() {
  // Hooks
  const copy = useCopy(blogListContent)
  const panelCopy = useCopy(filterPanelContent)
  const fmt = useFormat()

  // Render logic
  const table = (
    <ResourceTable
      fill
      resourceName={copy.resource}
      columns={articleColumns(copy, fmt)}
      items={[]}
      getId={(a) => a.id}
      href={() => ''}
      rowActions={() => null}
      bulkActions={() => null}
      loading
      query=""
      onQueryChange={noop}
      filterGroups={blogPostFilterGroups(
        NO_BLOG_POST_FILTERS,
        copy.filters,
        panelCopy,
        NO_FACETS,
        noop,
      )}
      views={
        <ViewSelect<null>
          value={null}
          onChange={noop}
          options={[{ value: null, label: copy.tabs.all }]}
          pending
        />
      }
      page={1}
      perPage={siteConfig.ui.rowsPerPage.default}
      total={0}
      onPageChange={noop}
      onPerPageChange={noop}
    />
  )

  return (
    <PageBody aria-busy="true">
      <MarketsTopBar
        section={{ label: copy.heading, href: routes.content.blogPosts(), icon: FileEdit }}
        actions={<Skeleton className="h-8 w-56 rounded-md" />}
      />
      {table}
    </PageBody>
  )
}

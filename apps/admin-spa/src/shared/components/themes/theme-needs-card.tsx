/** SOURCE OF TRUTH: "Before you publish" for an uploaded theme — WHAT: one line per kind of thing the theme uses and this store lacks (`themes.checkNeeds`) / WHY: menus, products, pages and apps belong to the store, so a theme file cannot bring them */
import type { ThemeNeeds } from '@commerce/core/theme-file'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import ScrollSection from '@/components/layout/scroll-section'
import type { themeImportContent } from '@/data/theme-import'

type ThemeNeedsCardProps = {
  copy: (typeof themeImportContent)['uploaded']
  needs: ThemeNeeds
}

/** The last part of an address: `hero.jpg`. */
const fileName = (url: string) => url.split('?')[0]?.split('/').pop() ?? url

/** What to add to this store before the uploaded theme goes live, in plain words. */
export default function ThemeNeedsCard({ copy, needs }: ThemeNeedsCardProps) {
  // Render logic
  const lists = [
    [copy.menus, needs.menus],
    [copy.pages, needs.pages],
    [copy.templates, needs.unusedTemplates],
    [copy.collections, needs.collections],
    [copy.products, needs.products],
    [copy.blogs, needs.blogs],
    [copy.apps, needs.apps],
    [copy.sources, needs.sources],
  ] as const
  const media = [
    [copy.brokenMedia, needs.brokenMedia],
    [copy.mediaElsewhere, needs.mediaElsewhere],
  ] as const
  const items = [
    ...lists.filter(([, names]) => names.length).map(([line, names]) => line(names.join(', '))),
    ...media
      .filter(([, urls]) => urls.length)
      .map(([line, urls]) => `${line(urls.length)} ${urls.map(fileName).join(', ')}`),
  ]

  return (
    <DataCard title={copy.heading} bodyClassName="flex flex-col gap-2 text-body">
      {items.length === 0 ? <EmptyState variant="inline" body={copy.none} /> : null}
      {items.length ? (
        <ScrollSection id="theme-needs" label={copy.heading} maxHeight="min(36rem, 70dvh)">
          <ul className="flex list-disc flex-col gap-1.5 pl-5 text-foreground">
            {items.map((item) => (
              <li key={item} className="wrap-anywhere">
                {item}
              </li>
            ))}
          </ul>
        </ScrollSection>
      ) : null}
    </DataCard>
  )
}

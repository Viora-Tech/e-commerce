/** Class strings of the Blocks theme's blog post blocks, kept whole for Tailwind. */
export const ARTICLE = {
  /** A post reads in one narrow column, whatever the section's own width. */
  column: '[&>.relative>*]:mx-auto [&>.relative>*]:max-w-[51rem]!',
  meta: 'flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-(--muted-foreground)',
  image: 'block w-full rounded-(--radius) bg-(--muted) object-cover',
  body: 'rte text-(--foreground)! font-(family-name:--font-body) leading-relaxed [&_a]:underline',
}

export const ARTICLE_RATIO: Record<string, string> = {
  wide: 'aspect-video',
  square: 'aspect-square',
  natural: 'h-auto',
}

export const POST = {
  /** A blog with no other post shows no lone "More posts" heading. */
  section: 'not-has-data-[slot=post-grid]:hidden',
  grid: 'grid gap-x-6 gap-y-8',
  card: 'flex flex-col gap-3 text-(--foreground)! no-underline! [&:hover_h3]:underline',
  picture: 'block aspect-video w-full rounded-(--radius) bg-(--muted) object-cover',
  title: 'm-0 text-base! leading-snug!',
}

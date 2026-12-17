/** Class strings of the Blocks theme's blog post blocks, kept whole for Tailwind. */
export const ARTICLE = {
  /** A post reads in one narrow column, whatever the section's own width. */
  column: '[&>.relative>*]:mx-auto [&>.relative>*]:max-w-[51rem]!',
  /** The words themselves 52rem wide, 1rem from the edges of a narrow window. */
  wider:
    '[&>.relative>*]:mx-auto [&>.relative>*]:w-[calc(100%-2rem)]! [&>.relative>*]:max-w-[52rem]! [&>.relative>*]:px-0! [&_.rte]:max-w-none! [&_.rte]:leading-[1.7]!',
  tag: 'rounded-[calc(var(--radius)*0.67)] border-[length:var(--border-width,0.0625rem)] border-solid border-[color-mix(in_srgb,var(--foreground)_15%,transparent)] bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] px-2.5 py-1 text-(--primary)',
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

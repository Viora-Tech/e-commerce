/**
 * Expanding panels (`KitPanels`, `KitPanel`): the class strings, kept whole here so Tailwind
 * finds them (`*-styles.ts` is scanned). Pure CSS, no script: on a computer the panels share a
 * row, the first is open (wide) until the pointer or focus is on another, which opens instead.
 * A closed panel shows only its heading, running up the side; its words and icons fade out. On a
 * phone the panels stack as short full-width rows, all open.
 *
 * The heading and small-print sizes are `!important`: inside an imported theme's page its
 * unlayered `h2 { font-size }` and `p` rules beat Tailwind's layered utilities.
 */

export const PANELS = {
  /** The row: a column on a phone, a row of the set height from tablet up. */
  row: [
    'flex flex-col gap-(--kp-gap) md:h-(--kp-height) md:flex-row',
    '[&>*]:h-(--kp-phone) md:[&>*]:h-auto md:[&>*]:min-w-0 md:[&>*]:flex-[1_1_0%]',
    'motion-safe:md:[&>*]:transition-[flex-grow] motion-safe:md:[&>*]:duration-600 motion-safe:md:[&>*]:ease-[cubic-bezier(0.2,0.8,0.2,1)]',
    // The open panel grows; its picture leans in a little.
    'md:[&:not(:has(>:hover,>:focus-within))>*:first-child]:grow-(--kp-grow) md:[&>*:hover]:grow-(--kp-grow) md:[&>*:focus-within]:grow-(--kp-grow)',
    'motion-safe:md:[&:not(:has(>:hover,>:focus-within))>*:first-child_img]:scale-[1.04] motion-safe:md:[&>*:hover_img]:scale-[1.04] motion-safe:md:[&>*:focus-within_img]:scale-[1.04]',
    // Panel titles: the panel's own heading look, upright and big when open.
    '[&_:is(h1,h2,h3,h4,h5,h6)]:m-0! [&_:is(h1,h2,h3,h4,h5,h6)]:text-[1.375rem]! [&_:is(h1,h2,h3,h4,h5,h6)]:leading-normal! [&_:is(h1,h2,h3,h4,h5,h6)]:font-bold! [&_:is(h1,h2,h3,h4,h5,h6)]:uppercase [&_:is(h1,h2,h3,h4,h5,h6)]:whitespace-nowrap [&_:is(h1,h2,h3,h4,h5,h6)]:text-white',
    'md:[&_:is(h1,h2,h3,h4,h5,h6)]:text-[clamp(1.5rem,2.4vw,2.125rem)]!',
    // Small print (the line on top, "Shop"): 13 px.
    '[&_p]:m-0! [&_p]:text-[0.8125rem]! [&_p]:leading-normal!',
    // Closed: only the heading, turned to run up the side.
    'md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(p,svg)]:opacity-0 md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(p,svg)]:opacity-0',
    'md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:[writing-mode:vertical-rl] md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:[writing-mode:vertical-rl]',
    'md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:rotate-180 md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:rotate-180',
    'md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:text-[1.25rem]! md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:text-[1.25rem]!',
    'motion-safe:md:[&_:is(p,svg)]:transition-opacity motion-safe:md:[&_:is(p,svg)]:delay-200',
  ].join(' '),
  /** Big titles: over the row's own sizes, for a theme that draws its panels as posters. */
  bigRow: [
    'max-md:gap-[calc(var(--kp-gap)*0.67)]!',
    '[&_:is(h1,h2,h3,h4,h5,h6)]:normal-case! [&_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.02em]!',
    'md:[&_:is(h1,h2,h3,h4,h5,h6)]:text-[clamp(1.75rem,1rem+2.6vw,3.5rem)]! md:[&_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.45]! md:[&_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.03em]!',
    'md:[&[class]:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:text-lg! md:[&[class]:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:text-lg!',
    'md:[&[class]:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.01em]! md:[&[class]:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.01em]! md:[&[class]:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.95]! md:[&[class]:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.95]!',
    // The open panel's edge takes the accent (its own `--primary` is white).
    '[--kp-accent:color-mix(in_srgb,var(--primary)_45%,transparent)] md:[&:not(:has(>:hover,>:focus-within))>*:first-child]:border-(--kp-accent)! md:[&>*:hover]:border-(--kp-accent)! md:[&>*:focus-within]:border-(--kp-accent)!',
    // The line on top: small print in its own box.
    '[&>*>:last-child>:first-child_p]:text-xs! [&>*>:last-child>:first-child_p]:font-medium!',
    // Closed: boxes that hold no heading (the line on top, the button) go with their words.
    'md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_[data-slot=group]:not(:has(:is(h1,h2,h3,h4,h5,h6)))]:opacity-0 md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_[data-slot=group]:not(:has(:is(h1,h2,h3,h4,h5,h6)))]:opacity-0',
    'motion-safe:md:[&_[data-slot=group]]:transition-opacity motion-safe:md:[&_[data-slot=group]]:delay-200',
  ].join(' '),
  bigPanel:
    'in-data-panels-big:rounded-[calc(var(--radius)*1.5)] in-data-panels-big:border-[length:var(--border-width,0.0625rem)] in-data-panels-big:border-solid in-data-panels-big:border-(--border) in-data-panels-big:bg-(--muted) md:in-data-panels-big:rounded-[calc(var(--radius)*2)] max-md:in-data-panels-big:px-4! max-md:in-data-panels-big:py-3.5! in-data-panels-big:[&>:last-child>:first-child]:self-start max-md:in-data-panels-big:[&>:last-child>:first-child]:self-end max-md:in-data-panels-big:[&>:last-child>:first-child]:-mt-0.5! max-md:in-data-panels-big:[&>:last-child>:first-child]:-mr-1!',
  bigPicture: 'in-data-panels-big:size-full! in-data-panels-big:max-w-none!',
  bigShade:
    'in-data-panels-big:bg-[linear-gradient(to_top,rgb(0_0_0/0.72),rgb(0_0_0/0.08)_55%,transparent)]!',
  /** One panel: a dark rounded card with its picture filling it, the blocks over a shade. */
  panel:
    'relative flex flex-col overflow-hidden rounded-[var(--radius,0.5rem)] bg-[#17171b] text-white no-underline',
  picture:
    'absolute inset-0 size-full object-cover motion-safe:transition-transform motion-safe:duration-800',
  shade: 'pointer-events-none absolute inset-0 bg-linear-to-b from-black/5 from-30% to-black/70',
  /** The panel's own words are white whatever the section's colours. */
  vars: {
    '--foreground': '#ffffff',
    '--muted-foreground': '#ffffff',
    '--primary': '#ffffff',
  } as Record<string, string>,
}

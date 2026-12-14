/**
 * The sample content the Add popover's live section previews are filled with (`lib/section-samples.ts`):
 * neutral words for an imaginary shop, never merchant data. Hindi in `data/hi/section-samples.ts`.
 */
export const sectionSamplesContent = {
  heading: 'Made for every day',
  subheading: 'New season pieces, crafted to last.',
  body: 'Thoughtfully designed in natural materials and made in small batches.',
  button: 'Shop now',
  eyebrow: 'New collection',
  quote: 'Beautifully made. I use it every single day.',
  author: 'Priya S.',
  question: 'How long does delivery take?',
  answer: 'Most orders arrive in 3 to 5 working days.',
  vendor: 'Your brand',
  products: [
    'Everyday tote',
    'Stoneware mug',
    'Brass desk lamp',
    'Steel bottle',
    'Canvas tote',
    'Glazed cup',
    'Reading lamp',
    'Travel bottle',
  ],
  collections: ['New in', 'Bestsellers', 'Gifts', 'Sale'],
  articles: ['How we make it', 'A guide to care', 'Behind the studio'],
  excerpt: 'A short look at what goes into every piece we make.',
  blog: 'Journal',
  date: '1 Jan 2026',
  /** The sample product page's option and its values (product page previews). */
  colour: 'Colour',
  colours: ['Black', 'Sand', 'Olive'],
  size: 'Size',
  sizes: ['Small', 'Large'],
}

export type SectionSamplesCopy = typeof sectionSamplesContent

/**
 * Copy for the theme editor's short block panels (Figma "Editor sidebars · Shopify copy", frames
 * 92 to 101). Field labels that a block already has come from its own fields.
 * Hindi overlay: `data/hi/customize-block-panels.ts`.
 */
export const blockPanelsContent = {
  shared: {
    more: 'More settings',
    /** The head's tooltip for a block inside another one. */
    inParent: (name: string, parent: string) => `${name} in ${parent}`,
    style: 'Style',
    width: 'Width',
    height: 'Height',
    layout: 'Layout',
    columns: 'Columns',
    grid: 'Grid',
    carousel: 'Carousel',
    row: 'Row',
    fit: 'Fit',
    small: 'S',
    medium: 'M',
    large: 'L',
    extraLarge: 'XL',
    left: 'Left',
    center: 'Centre',
    right: 'Right',
    stretch: 'Stretch',
  },
  button: {
    styles: {
      default: 'Primary',
      outline: 'Secondary',
      link: 'Link',
      dark: 'Dark',
      line: 'Line',
      raised: 'Raised',
      quiet: 'Quiet',
    } as Record<string, string>,
    full: 'Full',
  },
  heading: {
    size: 'Size',
    level: 'Level',
    paragraph: 'Paragraph',
    align: 'Align',
    main: "This is the page's main heading.",
    taken: (section: string) => `${section} already uses H1`,
  },
  group: {
    align: 'Align',
    gap: 'Gap',
    fill: 'Fill',
    colour: 'Colour and spacing',
    padding: 'Padding',
    mixed: 'Different on each side',
  },
  columns: {
    ratio: 'Ratio',
    gap: 'Gap',
    ratios: { '1:1': 'Same width', '2:1': 'Wide, then narrow', '1:2': 'Narrow, then wide' },
  },
  tabs: {
    list: 'Tabs',
    add: 'Add tab',
    fallback: (n: number) => `Tab ${n}`,
    looks: {
      underline: 'Underline',
      pills: 'Pills',
      outline: 'Outline',
      joined: 'Joined',
    } as Record<string, string>,
  },
  slideshow: {
    list: 'Slides',
    add: 'Add slide',
    fallback: (n: number) => `Slide ${n}`,
    autoplay: 'Autoplay',
    every: 'Change every',
    controls: 'Controls',
    arrows: 'Arrows',
    dots: 'Dots',
    both: 'Both',
    none: 'None',
  },
  slide: {
    content: 'Content',
    add: 'Add block',
  },
  testimonials: {
    list: 'Testimonials',
    add: 'Add testimonial',
    fallback: (n: number) => `Testimonial ${n}`,
    stars: 'Stars',
    reviews: 'From reviews',
    reviewsHelp: 'Shows your best 5-star reviews. The ones typed here are kept.',
  },
  related: {
    source: 'Source',
    sources: {
      recommended: 'Related',
      related: 'Same collection',
      picked: 'Picked by hand',
      collection: 'A collection',
      recent: 'Recently viewed',
    } as Record<string, string>,
    count: 'How many',
    hidden: "Hidden when there's nothing to show.",
  },
  products: {
    list: 'Products',
    add: 'Add product',
    remove: (name: string) => `Remove ${name}`,
  },
  signup: {
    button: 'Button',
    text: 'Text',
    arrow: 'Arrow',
    where: 'Signups go to Customers once they confirm by email.',
  },
  imageText: {
    side: 'Picture side',
  },
}

/**
 * Copy for the Blocks theme's content and marketing sections
 * (`sections/blocks-theme-content.tsx`): the words each new section starts with and the few
 * settings of their own. Plain words; no dashes.
 */
export const blocksContentCopy = {
  fields: {
    image: 'Background image',
    overlay: 'Overlay darkness (%)',
    height: 'Height',
    look: 'Look',
    panel: 'Panel',
    film: 'Full picture or video',
    video: 'Video',
    mobileVideo: 'Video for phones',
    showPoster: 'Show the picture until the video plays',
    posterLater: 'Fetch that picture when the slide comes up',
    whole: 'Show the whole video, nothing over it',
    toEnd: 'Play the video to its end before the next slide',
    hiddenTitle: 'Page heading for search (not shown)',
    align: 'Words sit',
    left: 'Left',
    center: 'Centre',
    right: 'Right',
    pinLast: 'Last block at the bottom',
    small: 'Small',
    medium: 'Medium',
    large: 'Large',
    source: 'Products from',
    collection: 'A collection',
    recommended: 'Related',
    closest: 'Closest, in stock only',
    related: 'Same collection',
    picked: 'Picked by hand',
    hideEmpty: 'Hide when empty',
    recent: 'Recently viewed',
  },
  slides: [
    {
      heading: 'New drops are here',
      text: '<p>Fresh gear every week, shipped fast across India.</p>',
      button: 'Shop new',
    },
    {
      heading: 'Built for the grind',
      text: '<p>Tested on our own desks before it reaches yours.</p>',
      button: 'Shop bestsellers',
    },
  ],
  logos: { heading: 'Brands we carry', alt: (n: number) => `Brand logo ${n}` },
  testimonials: {
    heading: 'What customers say',
    items: [
      {
        quote: '<p>Arrived in two days and feels even better than the photos.</p>',
        name: 'Aarav, Pune',
      },
      {
        quote: '<p>Great packing, quick replies on WhatsApp. Will order again.</p>',
        name: 'Meera, Delhi',
      },
      {
        quote: '<p>Exactly what I wanted, at a fair price. Highly recommend.</p>',
        name: 'Kabir, Bengaluru',
      },
    ],
  },
  faq: {
    heading: 'Questions, answered',
    items: [
      {
        q: 'How long does delivery take?',
        a: '<p>Most orders reach you in 2 to 5 days. You get a tracking link as soon as it ships.</p>',
      },
      {
        q: 'Can I pay cash on delivery?',
        a: '<p>Yes, cash on delivery is available on most PIN codes.</p>',
      },
      {
        q: 'What is your return policy?',
        a: '<p>Return unused items within 7 days of delivery for a full refund.</p>',
      },
    ],
  },
  richText: {
    heading: 'Talk about your brand',
    text: '<p>Share what makes your store different: the products you pick, how you test them and the people behind it.</p>',
    button: 'Read our story',
  },
  video: { heading: 'See it in action' },
  multirow: {
    rows: [
      {
        heading: 'Pick your setup',
        text: '<p>Mice, keyboards and pads that work together, chosen by people who play every day.</p>',
        button: 'Shop setups',
      },
      {
        heading: 'Tested before it ships',
        text: '<p>Every product is checked on our own desks, so you get gear that lasts.</p>',
        button: 'How we test',
      },
    ],
    alt: 'Picture for this row',
  },
  related: { heading: 'You may also like' },
  recent: { heading: 'Recently viewed' },
  sale: {
    heading: 'The big sale ends soon',
    text: '<p>Up to 40% off across the store. While stock lasts.</p>',
    button: 'Shop the sale',
  },
  contact: {
    heading: 'Get in touch',
    text: '<p>Questions about an order or a product? Write to us and we reply within a day.</p>',
    name: 'Name',
    email: 'Email',
    message: 'Message',
    send: 'Send',
  },
}

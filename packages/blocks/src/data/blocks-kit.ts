/**
 * Copy for the shared Blocks kit (`components/blocks-kit/`, `sections/blocks-kit*.tsx`): the
 * blocks the Waimers conversion adds beside the Blocks theme's own (video, countdown, carousel,
 * tabs, accordion, product loop, reviews, stats, forms, popups) and the colour scheme picker.
 * Plain words for merchants; no dashes.
 */
export const blocksKitContent = {
  labels: {
    KitVideo: 'Video',
    KitCountdown: 'Countdown',
  } as Record<string, string>,
  fields: {
    videoUrl: 'Video file URL',
    mobileVideoUrl: 'Phone video file URL (optional)',
    poster: 'Poster image',
    fit: 'Fit',
    cover: 'Fill and crop',
    contain: 'Show whole',
    ratio: 'Shape',
    natural: 'Its own',
    fill: 'Fill the group',
    autoplay: 'Play muted on its own, on a loop',
    controls: 'Show controls',
    priority: 'Main picture of the page (loads first)',
    yes: 'Yes',
    no: 'No',
    mode: 'Counts down to',
    deadline: 'A date',
    daily: "Today's cut-off",
    deadlineAt: 'Date and time (2026-12-31T18:00+05:30)',
    cutoffHour: 'Cut-off hour (0 to 23)',
    offsetMinutes: 'Time zone, minutes from UTC (India 330)',
    before: 'Text while it runs ({time} is the time left)',
    after: 'Text after it ends (blank hides it)',
    look: 'Look',
    text: 'Text',
    boxes: 'Boxes',
  },
  countdown: {
    /** Stands in for the time until the page is live, as the theme does. */
    placeholder: '…',
    units: { d: 'd', h: 'h', m: 'm', s: 's' },
    before: 'Ships today if you order in the next {time}',
    after: '',
  },
  scheme: {
    label: 'Colour scheme',
    page: 'Same as the page',
    /** Waimers' five schemes, by id (`WAIMERS_SCHEMES` in core keeps the same names). */
    names: {
      'scheme-1': 'White',
      'scheme-2': 'Night',
      'scheme-3': 'Charcoal',
      'scheme-4': 'Purple',
      'scheme-5': 'Mist',
    } as Record<string, string>,
  },
} as const

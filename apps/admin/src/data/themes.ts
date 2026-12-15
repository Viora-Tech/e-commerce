import { siteConfig } from '@commerce/config/site'
import type { ContrastPair, ThemePresetId } from '@commerce/core/theme'

/** Copy for Online Store › Themes: the library and the full-screen theme editor. */
export const themesContent = {
  title: 'Themes',
  save: 'Save',
  saved: 'Theme saved',
  failed: 'Could not save the theme',
  tabs: { label: 'Online store', themes: 'Themes', preferences: 'Preferences', seo: 'SEO' },
  library: {
    /** The slim top bar's section name, as Shopify's Online Store page. */
    section: 'Online Store',
    previewStore: 'Preview store',
    /** The live theme's subtitle: "Glide · Last saved: 25 Nov by Asha". */
    liveLine: (name: string, saved: string) => `${name} · ${saved}`,
    editTheme: 'Edit theme',
    /** The live theme card's ⋯ menu (Shopify's has no label on the button). */
    liveActions: 'Live theme actions',
    /** Shopify's Online Store cards, top to bottom. */
    draftHeading: 'Draft themes',
    importMenu: 'Import',
    importZip: 'Upload zip file',
    newTheme: 'New',
    discoverHeading: 'Discover themes',
    /** Shopify's "by Shopify" under each Discover tile: who made the preset. */
    presetBy: `by ${siteConfig.brand.name}`,
    addPresetTheme: 'Add',
    addPresetLabel: (name: string) => `Add ${name}`,
    presetPreviewAlt: (name: string) => `${name} theme preview`,
    bringHeading: 'Bring your Shopify theme',
    rollouts: {
      heading: 'Schedule changes to your online store',
      body: 'Prepare changes to your theme for upcoming launches, limited-time events, or A/B tests. Launch together with discounts, catalogs, and checkout updates.',
      action: 'Try Rollouts',
      learnMore: 'Learn more',
    },
    /** The ▾ beside a draft's Publish, as Shopify's: rollouts that will publish it. */
    publishOptions: 'Publish options',
    noRollouts: 'No rollouts found',
    createRollout: 'Create rollout',
    /** The line under Discover themes, as Shopify's "Learn more about themes". */
    learnMoreAbout: 'Learn more about',
    learnMoreThemes: 'themes',
    /** The library's read failed (the page shows Try again). */
    loadFailed: 'Could not load themes',
    live: 'Live',
    lastSaved: (when: string) => `Last saved: ${when.charAt(0).toLowerCase()}${when.slice(1)}`,
    savedBy: (saved: string, who: string) => `${saved} by ${who}`,
    unsaved: 'Unsaved changes',
    unsavedHelp:
      'Edits in Customize that are not saved yet. Open Customize to save or discard them.',
    customize: 'Customize',
    editCode: 'Edit code',
    importReport: 'Import report',
    preview: 'Preview',
    publish: 'Publish',
    rename: 'Rename',
    duplicate: 'Duplicate',
    download: 'Download theme settings',
    versions: 'Version history',
    delete: 'Delete',
    actions: 'Theme actions',
    thumbnail: (name: string) => `${name} on your storefront`,
    pictureHint: 'The picture updates each time you save the home page in Customize.',
    coverHint:
      'Your home page cover. A full picture is taken when you save the home page in Customize.',
    emptyTitle: 'No draft themes yet',
    emptyBody: 'Add one from a preset below, or duplicate the live theme.',
    duplicateCurrent: 'Duplicate live theme',
    preset: 'Preset',
    importBody:
      'Upload the theme zip Shopify emails you. It keeps its look and runs on our cart, checkout (UPI, COD, GST) and accounts. Your live theme does not change.',
    importAction: 'Upload theme zip',
    published: (name: string) => `${name} is now live`,
    duplicated: (name: string) => `Added ${name}`,
    renamed: 'Theme renamed',
    deleted: 'Theme deleted',
    failed: 'Something went wrong. Try again.',
  },
  /** Online Store › Themes: opt-in section packs (Zero Drift), turned on per theme. */
  packs: {
    heading: 'Section packs',
    body: 'Extra sections for the theme editor, turned on for each theme on its own. Pages that already use them keep working either way.',
    zeroDrift: 'Zero Drift sections',
    zeroDriftHelp:
      'The Zero Drift theme’s sections (drops, Discord, social wall, product extras) in Customize’s Add menu.',
    live: (name: string) => `${name} (live)`,
    on: (pack: string, theme: string) => `${pack} turned on for ${theme}`,
    off: (pack: string, theme: string) => `${pack} turned off for ${theme}`,
    failed: 'Could not save. Try again.',
  },
  /** Online Store › Themes: real shoppers' page speed (Core Web Vitals, p75 of 28 days). */
  performance: {
    heading: 'Web performance',
    body: (days: number) =>
      `How fast your store loads for real shoppers, last ${days} days (75th percentile).`,
    collecting: 'Collecting data',
    collectingBody:
      'Page speed is measured in shoppers’ browsers. It shows here once enough visits come in.',
    metrics: {
      LCP: 'Loading (LCP)',
      INP: 'Responsiveness (INP)',
      CLS: 'Visual stability (CLS)',
    } as Record<string, string>,
    hints: {
      LCP: 'Time until the biggest image or text block shows. Good is 2.5 s or less.',
      INP: 'Delay between a tap or click and the page responding. Good is 200 ms or less.',
      CLS: 'How much the page jumps while it loads. Good is 0.1 or less.',
    } as Record<string, string>,
    ratings: { good: 'Good', 'needs-work': 'Needs work', poor: 'Poor' } as Record<string, string>,
    samples: (n: number) => (n === 1 ? '1 reading' : `${n} readings`),
    devices: 'Page loads by device',
    /** Shopify's strip at the top of Themes: the period pill and short metric names. */
    days: (n: number) => `${n} days`,
    scrollBack: 'Show earlier stats',
    scrollOn: 'Show more stats',
    short: { LCP: 'LCP P75', INP: 'INP P75', CLS: 'Cumulative Layout Shift' } as Record<
      string,
      string
    >,
    mobile: 'Mobile',
    desktop: 'Desktop',
    loads: (n: number) => (n === 1 ? '1 load' : `${n} loads`),
  },
  addDialog: {
    title: 'Add theme',
    body: 'Start from a preset, or from scratch. Your logo and favicon come along; the theme stays unpublished until you publish it.',
    blank: 'Start from scratch',
    blankBody: 'Base settings and empty pages: a header, a footer and each page’s main section.',
    blankName: 'Blank theme',
    blocks: 'Blocks',
    blocksBody: 'Built from groups and blocks you can move anywhere. Starts with a footer.',
    name: 'Theme name',
    cancel: 'Cancel',
    confirm: 'Add theme',
  },
  /**
   * Version history (Figma 697:4526), one design for the library's ⋯ menu and the editor:
   * "Now" (the current drafts), then each time the theme went live.
   */
  versionHistory: {
    title: 'Version history',
    body: (name: string) =>
      `Every save and publish of ${name}. The newest 20 of each page are kept.`,
    now: 'Now',
    current: 'Current draft',
    /** The library's "Now" row: it does not know who made the drafts. */
    unsavedDrafts: 'Unsaved changes in Customize',
    live: 'Live',
    published: 'Published',
    saved: 'Saved',
    preview: 'Preview',
    previewHelp: 'Opens this version of the store in a new tab',
    restore: 'Restore',
    restoreNote: 'Its pages replace the current draft. Nothing goes live until you publish.',
    restored: {
      editor: 'Restored as your draft. Nothing goes live until you publish.',
      library: 'Restored as unsaved changes. Open Customize to review and publish.',
    },
    restoreFailed: 'Could not restore that version',
    loading: 'Loading versions',
    failed: 'Could not load versions',
    empty: 'No versions yet. One is kept each time you save.',
  },
  /** Theme settings for a theme made from "Blocks": the few tokens every block reads. */
  blocksStyle: {
    heading: 'Blocks style',
    help: 'A few settings that restyle every group and block in this theme.',
    base: 'Base colour',
    accent: 'Accent colour',
    border: 'Border colour',
    borderWidth: 'Border width',
    radius: 'Corner radius',
    headingFont: 'Heading font',
    bodyFont: 'Body font',
    blockBorderWidth: 'Block border width',
    blockRadius: 'Block corner radius',
    px: (n: number) => `${n}px`,
  },
  renameDialog: {
    title: 'Rename theme',
    name: 'Theme name',
    cancel: 'Cancel',
    confirm: 'Save',
  },
  deleteDialog: {
    title: (name: string) => `Delete ${name}?`,
    body: 'The theme and its settings are removed for good. This cannot be undone.',
    cancel: 'Cancel',
    confirm: 'Delete theme',
  },
  editor: {
    back: 'Back to themes',
    live: 'Live',
    draft: 'Unpublished',
    unsaved: 'Unsaved changes',
    savedAt: 'All changes saved',
    publish: 'Publish',
    publishing: 'Publishing',
    published: 'Theme is live',
    publishUnsaved: 'Save your changes before publishing',
    discard: 'Discard',
    tabs: { settings: 'Theme settings' },
    panelLabel: 'Theme editor panels',
  },
  unavailable: {
    heading: 'Theme unavailable',
    body: 'You need access to the online store to edit its theme.',
  },
  presets: {
    heading: 'Presets',
    reset: 'Reset to preset',
    resetHelp: 'Puts every setting back to the chosen preset. Logo and favicon stay.',
    items: {
      waimers: { label: 'Waimers', body: 'Ink buttons, purple accents' },
      minimal: { label: 'Minimal', body: 'Quiet greys, square corners' },
      bold: { label: 'Bold', body: 'Heavy type, bright orange' },
      soft: { label: 'Soft', body: 'Warm tones, round corners' },
    } satisfies Record<ThemePresetId, { label: string; body: string }>,
  },
  preview: {
    label: 'Storefront preview',
    devices: { desktop: 'Desktop', tablet: 'Tablet', mobile: 'Mobile' },
    modes: { light: 'Light', dark: 'Dark' },
    connecting: 'Connecting to your storefront',
    openStore: 'Open storefront',
  },
  groups: {
    colours: 'Colours',
    typography: 'Typography',
    buttons: 'Buttons',
    cards: 'Product cards',
    layout: 'Layout',
    brand: 'Brand',
  },
  colours: {
    editing: (mode: 'light' | 'dark') =>
      mode === 'light' ? 'Editing light mode colours' : 'Editing dark mode colours',
    roles: {
      background: 'Background',
      text: 'Text',
      textMuted: 'Muted text',
      line: 'Borders',
      surface: 'Cards and panels',
      button: 'Primary',
      buttonText: 'Text on primary',
      accent: 'Accent',
    },
    status: { success: 'Success', danger: 'Error', sale: 'Sale badge' },
    darkMode: 'Dark mode',
    darkModeHelp: 'Shoppers can switch between light and dark.',
    darkDefault: 'First visit shows',
    darkDefaults: { system: 'Device setting', light: 'Light', dark: 'Dark' },
    hexInvalid: 'Use a hex colour like #1F1F21',
  },
  contrast: {
    heading: 'Hard to read',
    swatch: 'Aa',
    pairs: {
      text: 'Text on background',
      muted: 'Muted text on background',
      surface: 'Text on cards',
      onBrand: 'Text on primary',
      button: 'Button text',
      sale: 'Sale badge text',
    } satisfies Record<ContrastPair, string>,
    ratio: (mode: 'light' | 'dark', ratio: number) =>
      `${mode === 'light' ? 'Light' : 'Dark'} mode, ${ratio.toFixed(1)}:1. Aim for 4.5:1 or more.`,
  },
  typography: {
    pairings: 'Pairings',
    heading: 'Heading font',
    body: 'Body font',
    sample: 'The quick brown fox jumps over the lazy dog',
    headingScale: 'Heading size',
    bodySize: 'Body text size',
    tracking: 'Heading letter spacing',
    /** The font popover (frame 33). */
    search: 'Search fonts',
    inTheme: 'In this theme',
    allFonts: 'All fonts',
    noFonts: 'No fonts match',
  },
  buttons: {
    style: 'Style',
    styles: { solid: 'Solid', outline: 'Outline' },
    colour: 'Colour',
    colours: { text: 'Text colour', brand: 'Primary colour' },
    uppercase: 'Uppercase labels',
    radius: 'Corner radius',
    preview: 'Add to cart',
  },
  css: {
    label: 'Custom CSS',
    placeholder: '.product-card__title { letter-spacing: 0.02em; }',
    limit: (used: number, max: number) =>
      `${used.toLocaleString('en-IN')} of ${max.toLocaleString('en-IN')} characters`,
  },
  layout: {
    pageWidth: 'Page width',
    sectionSpacing: 'Section spacing',
    roundedSections: 'Rounded sections',
    animations: 'Section animations',
    animationsHelp: 'Off stops every section from animating as it scrolls into view.',
    inputRadius: 'Input corner radius',
    borderWidth: 'Border thickness',
  },
  units: {
    px: (n: number) => `${n}px`,
    times: (n: number) => `${n.toFixed(2)}x`,
    em: (n: number) => `${n.toFixed(2)}em`,
  },
} as const

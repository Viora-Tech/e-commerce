/**
 * Copy for Online Store › Themes in its card layout (Figma "Editor sidebars · Shopify copy",
 * frames 72 to 75): the Current theme card, the Theme library, Add theme and Share a preview.
 * The rest of the page keeps its words in `themes.ts`.
 */
export const themesPageContent = {
  title: 'Themes',
  addTheme: 'Add theme',
  fromPreset: 'Start from a preset',
  fromPresetHelp: 'Our presets, Blocks, or an empty theme',
  fromZip: 'Upload zip file',
  fromZipHelp: 'From Shopify, or a theme you downloaded',
  currentTheme: 'Current theme',
  library: 'Theme library',
  draft: 'Draft',
  saved: (when: string) => `Saved ${when}`,
  savedBy: (saved: string, who: string) => `${saved} by ${who}`,
  remove: 'Remove',
  removed: 'Theme removed',
  removeTitle: (name: string) => `Remove ${name}?`,
  removeConfirm: 'Remove theme',
  published: (name: string) => `${name} is live`,
  viewStore: 'View store',
} as const

/** Share a preview (frame 74), from the Themes page and the theme editor. */
export const themeShareContent = {
  action: 'Share preview',
  title: (name: string) => `Share a preview of ${name}`,
  link: 'Preview link',
  copy: 'Copy',
  copied: 'Link copied',
  copyFailed: 'Could not copy the link. Select it and copy it yourself.',
  /** The days are `THEME_SHARE_TTL_SECONDS` in `@commerce/core`. */
  help: 'Works for 14 days. Anyone with the link sees this draft, not your live theme.',
  open: 'Open preview',
  qr: 'QR code that opens the preview on a phone',
  failed: 'Could not make a preview link.',
  retry: 'Try again',
} as const

/** The theme's name in the editor's top bar, a menu (frame 76). */
export const themeNameMenuContent = {
  label: (name: string) => `${name}: theme menu`,
  newTab: 'Preview in a new tab',
} as const

/**
 * Copy for the theme editor's tools around the canvas: Version history as a side panel
 * (Figma 1234:479), the Ctrl+K command bar (Figma 1235:163) and the ⋯ menu (Figma 1232:354).
 * Hindi overlay: `data/hi/customize-tools.ts`.
 */
export const customizeToolsContent = {
  versions: {
    title: 'Version history',
    close: 'Close version history',
    body: (name: string) =>
      `Every save and publish of ${name}. The newest 20 of each page are kept.`,
    now: 'Now',
    current: 'Current draft',
    unsaved: 'Unsaved changes',
    live: 'Live',
    published: 'Published',
    saved: 'Saved',
    preview: 'Preview',
    restore: 'Restore',
    loading: 'Loading versions',
    failed: 'Could not load versions',
    empty: 'No versions yet. One is kept each time you save.',
    /** The short line under a version: what it changed. */
    summary: {
      edited: (names: string) => `Edited ${names}`,
      added: (names: string) => `added ${names}`,
      removed: (names: string) => `removed ${names}`,
      more: (n: number) => `and ${n} more`,
      none: 'No section changes',
    },
    /** The top bar while a version is on the canvas. */
    viewingOld: 'Viewing an old version',
    previewing: (when: string, who: string | null) =>
      who ? `Previewing the version from ${when} by ${who}` : `Previewing the version from ${when}`,
    backToDraft: 'Back to draft',
    restored: 'Version restored as your draft. Nothing goes live until you save or publish.',
    undo: 'Undo',
    undone: 'Restore undone',
    restoreFailed: 'Could not restore that version',
    frameTitle: 'The store as this version had it',
  },
  command: {
    label: 'Command bar',
    placeholder: 'Search sections, pages, settings and actions',
    empty: 'Nothing matches',
    groups: { add: 'Add', goTo: 'Go to', do: 'Do' },
    addSection: 'Add section',
    after: (name: string) => `after ${name}`,
    atEnd: 'at the end of the page',
    section: 'Section',
    page: 'Page',
    panel: 'Panel',
    themeSettings: 'Theme settings',
    appEmbeds: 'App embeds',
    turnOn: (name: string) => `Turn on ${name}`,
    turnOff: (name: string) => `Turn off ${name}`,
    undo: 'Undo',
    redo: 'Redo',
    save: 'Save',
    publish: 'Publish',
    preview: 'Preview in new tab',
    device: { desktop: 'Show desktop', tablet: 'Show tablet', mobile: 'Show phone' },
    shortcuts: 'Keyboard shortcuts',
    versions: 'Version history',
    remove: (name: string) => `Remove “${name}”`,
    keys: { move: 'to move', run: 'to run', close: 'to close' },
  },
  menu: {
    previewStore: 'Preview store',
    shortcuts: 'Keyboard shortcuts',
    rename: 'Rename theme',
    duplicate: 'Duplicate theme',
    duplicated: (name: string) => `${name} created. It is in your theme library.`,
    duplicateFailed: 'Could not duplicate the theme',
    renamed: 'Theme renamed',
    renameFailed: 'Could not rename the theme',
    help: 'Help docs',
    status: (live: boolean, saved: string) =>
      `${live ? 'Live' : 'Unpublished'} · last saved ${saved}`,
  },
} as const

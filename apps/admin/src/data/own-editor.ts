/**
 * Copy for the own theme editor (phase 1, `components/themes/own-editor`), and the Preferences
 * switch that turns it on. Hindi overlay: `data/hi/own-editor.ts`.
 */
export const ownEditorContent = {
  bar: {
    exit: 'Exit',
    desktop: 'Desktop',
    mobile: 'Mobile',
    undo: 'Undo',
    redo: 'Redo',
    save: 'Save',
    publish: 'Publish',
    saved: 'Saved',
    unsaved: 'Unsaved changes',
    draftSaving: 'Saving draft…',
    draftFailed: 'Draft not saved. It will be tried again.',
    savedToast: 'Changes saved',
    saveFailed: 'Could not save. Try again.',
    published: 'Theme published',
    publishFailed: 'Could not publish the theme',
    loadFailed: 'Could not open this page',
    retry: 'Try again',
    newEditor: 'New editor',
    history: 'Version history',
    closeHistory: 'Close version history',
    ai: 'Build with AI',
    closeAi: 'Close AI',
  },
  tabs: {
    sections: 'Sections',
    theme: 'Theme settings',
    apps: 'App embeds',
  },
  layers: {
    header: 'Header',
    template: 'Template',
    footer: 'Footer',
    addSection: 'Add section',
    addBlock: 'Add block',
    hide: 'Hide',
    show: 'Show',
    duplicate: 'Duplicate',
    remove: 'Remove',
    more: (name: string) => `More for ${name}`,
    toggle: (name: string) => `Show or hide blocks in ${name}`,
    search: 'Search sections',
    none: 'Nothing found',
    drag: {
      instructions: 'Press space to pick up a row, arrows to move it, space to drop it.',
      handle: (title: string) => `Move ${title}`,
      picked: (title: string) => `Picked up ${title}`,
      moved: (title: string, position: number, total: number) =>
        `${title} moved to ${position} of ${total}`,
      dropped: (title: string, position: number, total: number) =>
        `${title} dropped at ${position} of ${total}`,
      cancelled: (title: string) => `${title} put back`,
    },
  },
  inspector: {
    empty: 'Pick a section or block on the left or on the page to change its settings.',
    noSettings: 'This part has no settings of its own.',
    page: 'Page settings',
    notYet: 'This setting is edited in the current editor for now.',
  },
  /** Online Store › Preferences: the switch for this editor. */
  preference: {
    heading: 'Theme editor (testing)',
    body: 'A new, faster theme editor is being built. Turn it on to try it on this store; turn it off to go back to the current editor at any time. Your theme is saved the same way in both.',
    own: 'Use the new theme editor',
    ownHelp: 'Customize opens the new editor. Some tools of the current editor are not in it yet.',
  },
} as const

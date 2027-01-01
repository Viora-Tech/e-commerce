import { siteConfig } from '@commerce/config/site'
import type { NewFileKind } from '@commerce/core/theme-code'

/** Copy for Online store › Themes › Edit code (Figma "Theme editor · 5 · Edit code"). */
export const themeCodeContent = {
  title: 'Edit code',
  back: 'Back to themes',
  badge: { imported: 'Imported from Shopify', native: `${siteConfig.brand.name} theme` },
  search: {
    placeholder: 'Search files',
    label: 'Search files',
    empty: 'No file matches',
  },
  status: {
    saved: 'All changes saved',
    unsaved: 'Unsaved',
    problems: (n: number) => (n === 1 ? '1 problem' : `${n} problems`),
  },
  undo: 'Undo the last change',
  versions: 'Version history',
  preview: 'Preview',
  save: 'Save',
  saveShortcut: 'Save ⌘S',
  fixToSave: (n: number) => (n === 1 ? 'Fix 1 problem to save' : `Fix ${n} problems to save`),
  saving: 'Saving…',
  savedToast: (file: string) => `${file} saved`,
  draftSavedToast: (file: string) => `${file} saved. Publish to put it on your store.`,
  drafts: {
    count: (n: number) => (n === 1 ? '1 file not published' : `${n} files not published`),
    help: 'Saved changes stay off your store until you publish. Preview shows them.',
    publish: 'Publish',
    publishing: 'Publishing…',
    discard: 'Discard',
    published: (n: number) => (n === 1 ? '1 file published' : `${n} files published`),
    /** One Publish covers Edit code's files and Customize's unsaved templates. */
    publishedAll: (files: number, templates: number) =>
      files && templates
        ? 'Code and Customize changes published'
        : templates
          ? 'Customize changes published'
          : files === 1
            ? '1 file published'
            : `${files} files published`,
    customizeSaved: (n: number) =>
      n === 1 ? 'Customize: 1 template saved.' : `Customize: ${n} templates saved.`,
    /** Beside the count: Customize has unsaved templates that Publish here also puts live. */
    customizeCount: (n: number) =>
      n === 1 ? '1 template unsaved in Customize' : `${n} templates unsaved in Customize`,
    customizeHelp:
      'Publish here also saves what is unsaved in Customize, so one Publish puts every change live.',
    moreFiles: (names: string, n: number) => `${names} and ${n} more`,
    publishFailed: 'Could not publish your changes',
    discarded: 'Unpublished changes discarded',
    discardFailed: 'Could not discard your changes',
    publishDialog: {
      title: 'Publish your code changes?',
      body: (n: number) =>
        `${n === 1 ? '1 file goes' : `${n} files go`} live on your store together. Each file keeps its earlier versions in Version history.`,
      files: (names: string) => `Changed: ${names}.`,
      /** Customize also has unsaved templates: they go live with the files. */
      customize: (n: number) =>
        `Customize's unsaved changes on ${n === 1 ? '1 template' : `${n} templates`} go live with them, so you do not need to save there too.`,
      /** Only Customize has changes: Publish here saves them, as Save in Customize does. */
      customizeOnly: (n: number) =>
        `Customize has unsaved changes on ${n === 1 ? '1 template' : `${n} templates`}. Publish saves them, as Save in Customize does.`,
      titleAll: 'Publish everything?',
      confirm: 'Publish',
      cancel: 'Cancel',
    },
    discardDialog: {
      title: 'Discard unpublished changes?',
      body: 'Every saved but unpublished file goes back to what your store shows now. This cannot be undone.',
      confirm: 'Discard',
      cancel: 'Keep them',
    },
  },
  saveFailed: 'Could not save this file',
  loadFailed: 'Could not open this file',
  filesFailed: 'Could not load the theme’s files',
  retry: 'Try again',
  files: {
    heading: 'Files',
    add: 'Add a new file',
    locked: 'locked',
    library: `${siteConfig.brand.name} library`,
    more: (n: number) => `… ${n} more`,
    folders: {
      layout: 'layout',
      templates: 'templates',
      sections: 'sections',
      blocks: 'blocks',
      snippets: 'snippets',
      assets: 'assets',
      config: 'config',
      locales: 'locales',
    } as Record<string, string>,
    unsaved: 'Unsaved changes',
    unpublished: 'Saved, not published',
    justPublished: 'Published just now',
    problem: 'Has a problem',
  },
  tabs: { close: (file: string) => `Close ${file}` },
  editor: {
    label: (file: string) => `Code of ${file}`,
    fixIt: 'Fix it to save.',
  },
  readOnly: {
    status: 'Read-only',
    binary: 'This file is an image or font. Replace it by importing the theme again.',
    importSource:
      'This file was read when the theme was imported. Change what it held in the theme editor.',
    openEditor: 'Open in theme editor',
  },
  bar: {
    encoding: 'UTF-8',
    position: (line: number, column: number) => `Ln ${line}, Col ${column}`,
    spaces: 'Spaces: 2',
    changed: (n: number) => (n === 1 ? '1 line changed' : `${n} lines changed`),
    problems: (n: number) => (n === 1 ? '1 problem' : `${n} problems`),
    languages: {
      liquid: 'Liquid',
      json: 'JSON',
      css: 'CSS',
      js: 'JavaScript',
      svg: 'SVG',
      text: 'Text',
    } as Record<string, string>,
    librarySection: `${siteConfig.brand.name} library section`,
  },
  problems: { heading: 'Problems' },
  locked: {
    title: (name: string) => `${name} is part of the ${siteConfig.brand.name} library`,
    body: `This section is part of the ${siteConfig.brand.name} library. Its code is not editable — change it with its settings in the theme editor, or add it to a page and choose Save for reuse in its menu to make your own copy.`,
    usedOn: (where: string) => `Used on: ${where}`,
    unused: 'Not used on any page of this theme yet',
    updates: `Updates: improved by ${siteConfig.brand.name}, applied automatically`,
    openEditor: 'Open in theme editor',
  },
  leave: {
    title: 'Leave without saving?',
    body: 'Your changes to the open files will be lost.',
    confirm: 'Discard changes',
    cancel: 'Keep editing',
  },
  add: {
    title: 'Add a new file',
    body: 'Files you add belong to this theme and are yours to edit.',
    kindLabel: 'What are you adding?',
    nameLabel: 'File name',
    nameHelp: 'Lowercase letters, numbers and hyphens.',
    sectionHelp:
      'Lowercase letters, numbers and hyphens. Starts with a {% schema %} so it shows in the theme editor.',
    templateHelp:
      'The page type, a dot, then a name: product.preorder. It starts as a copy of the default.',
    cancel: 'Cancel',
    create: 'Create file',
    created: (path: string) => `${path} added`,
    failed: 'Could not add the file',
    kinds: {
      section: 'Custom section',
      snippet: 'Snippet',
      block: 'Block',
      template: 'Template',
      stylesheet: 'Stylesheet',
      script: 'Script',
      layout: 'Layout',
      locale: 'Locale',
    } satisfies Record<NewFileKind, string>,
  },
  history: {
    heading: 'Versions',
    now: 'Now',
    draft: 'Draft',
    live: 'Live',
    imported: 'Imported',
    created: 'Added',
    published: 'Published',
    current: 'Current draft',
    empty: 'This file has no saved versions yet. Each save adds one.',
    noHistory: 'Theme settings keep no versions. Each save replaces them.',
    loadFailed: 'Could not load the versions',
    restoreFile: 'Restore this file',
    restoreTheme: 'Restore whole theme',
    restoreThemeHelp: 'Puts every template back as this version left it, as drafts.',
    restored: 'Restored into the editor. Save to keep it.',
    themeRestored: (n: number) =>
      n === 1 ? '1 template restored as a draft' : `${n} templates restored as drafts`,
    restoreFailed: 'Could not restore this version',
    comparing: (when: string, who: string | null) =>
      who
        ? `Comparing ${when} (${who}) with current draft`
        : `Comparing ${when} with current draft`,
    changes: (n: number) => (n === 1 ? '1 change' : `${n} changes`),
    close: 'Close version history',
    pick: 'Pick a version to compare it with the open file.',
  },
}

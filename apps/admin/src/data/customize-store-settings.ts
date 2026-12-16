import { PREFERENCE_LIMITS } from '@commerce/core/preferences'

/** The editor's Store settings accordion (frame 80). Hindi overlay: `data/hi/customize-store-settings.ts`. */
export const customizeStoreSettingsContent = {
  title: 'Store settings',
  intro: 'These apply to every theme.',
  name: { title: 'Store name', label: 'Store name', required: 'Enter a store name' },
  password: {
    title: 'Password page',
    lock: 'Lock the store with a password',
    lockHelp: 'Only people with the password can shop',
    password: 'Password',
    passwordHelp: `At least ${PREFERENCE_LIMITS.passwordMin} characters`,
    message: 'Message on the page',
    messageHint: 'Opening soon. Drop your email.',
  },
  search: { title: 'Search engines', seoTitle: 'Title', seoDescription: 'Description' },
  save: 'Save',
  discard: 'Discard',
  saved: 'Store settings saved',
  failed: 'Could not save the store settings. Try again.',
  loadFailed: 'Could not load this setting.',
  retry: 'Try again',
} as const

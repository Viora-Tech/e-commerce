import { definePlugin } from '@commerce/plugins'
import { desc, eq } from 'drizzle-orm'
import { contactMessage } from './schema'

export const FORMS_ID = 'forms'

/**
 * Forms: forms the merchant builds and shares as a link (`/forms/<slug>`, e.g. a manufacturer's
 * details for a WPC approval), and the contact and advice forms of an imported Shopify theme
 * (`{% form 'contact' %}`). Each submission is saved here and emailed. Without the app
 * the theme's form shows "unavailable". Own code throughout; no open-source app was a
 * clearly better fit for a message table and one email (see docs/open-source-radar.md).
 */
export const formsPlugin = definePlugin({
  id: FORMS_ID,
  name: 'Forms',
  version: '1.0.0',
  kind: 'builtin',
  category: 'marketing',
  description:
    'Build forms to share as a link, and make the contact forms of your theme work. Every answer is saved here and emailed to you.',
  listing: {
    tagline: 'Build forms to share as a link, and make your theme’s contact forms work.',
    highlights: [
      'Build a form with text, choices and file uploads, and share its link',
      'Saves every answer, with a CSV export',
      'Emails each one to you',
    ],
    guide: '/merchant-guide/apps/forms',
    worksWith: ['Themes imported from Shopify'],
    keywords: ['contact form', 'form builder', 'messages', 'file upload'],
    faq: [
      {
        question: 'Do I need this app?',
        answer:
          'If you want to collect details through a form link, or your theme was imported from Shopify and has contact forms. Without it, those forms have nowhere to send.',
      },
      {
        question: 'Where do the messages go?',
        answer:
          'Each one is saved in the app and emailed to your store’s address, or to the address you set on the form. Uploaded files stay private: only your staff can download them.',
      },
    ],
  },
  access: {
    resources: [
      {
        resource: 'customers',
        level: 'write',
        why: 'Saves the answers people send from your forms and your theme’s contact forms',
      },
    ],
    summary: 'saves form answers',
  },
  // The newest contactMessage is the app's last use, for the Installed apps list.
  lastUsed: async (tx, storeId) => {
    const [row] = await tx
      .select({ at: contactMessage.createdAt })
      .from(contactMessage)
      .where(eq(contactMessage.storeId, storeId))
      .orderBy(desc(contactMessage.createdAt))
      .limit(1)
    return row ? { at: row.at, summary: 'Got a form message' } : null
  },
  provides: {},
  admin: {
    icon: 'Inbox',
    pages: [
      { path: '', title: 'Forms', navLabel: 'Forms', icon: 'FileText' },
      // Before `[id]`: the first matching page wins.
      { path: 'contact', title: 'Contact messages', navLabel: 'Contact messages', icon: 'Inbox' },
      { path: '[id]', title: 'Edit form' },
      { path: '[id]/submissions', title: 'Submissions' },
    ],
  },
})

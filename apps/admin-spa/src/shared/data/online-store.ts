/** Copy for the Online Store sales channel. */
export const onlineStoreContent = {
  /** Shopify's yellow banner on Online Store pages while the store asks for a password. */
  access: {
    heading: 'Store access is restricted',
    body: 'Only visitors with the password can access your online store.',
    action: 'Manage access',
  },
  pages: {
    title: 'Pages',
    add: 'Add page',
    search: 'Search pages',
    columns: { title: 'Title', url: 'URL', status: 'Status', updated: 'Updated' },
    status: { published: 'Published', draft: 'Draft' },
    empty: { heading: 'No pages yet', body: 'Add a page to start building with the editor.' },
  },
  /** A page, and Add page, as Shopify's page form. */
  form: {
    back: 'Pages',
    /** Opened from an SEO issue's Edit (audit #176). */
    backSeo: 'SEO',
    /** The new page's title above the form, as Shopify's. */
    addTitle: 'Add page',
    title: 'Title',
    titlePlaceholder: 'e.g., About us, Sizing chart, FAQ',
    content: 'Content',
    unsaved: 'Unsaved changes',
    save: 'Save',
    saving: 'Saving',
    discard: 'Discard',
    saved: 'Page saved',
    created: 'Page created',
    failed: 'Could not save the page',
    /** Shopify's bar: Duplicate, View, More actions ▾ (Delete page), previous and next page. */
    duplicate: 'Duplicate',
    duplicated: 'Page duplicated',
    copyTitle: (title: string) => `${title} (copy)`,
    view: 'View',
    moreActions: 'More actions',
    deletePage: 'Delete page',
    deleteTitle: (title: string) => `Delete ${title}?`,
    deleteBody: 'The page leaves your store and links to it stop working. This cannot be undone.',
    deleteConfirm: 'Delete page',
    cancel: 'Cancel',
    deleted: 'Page deleted',
    previous: 'Previous page',
    next: 'Next page',
    seo: {
      heading: 'Search engine listing',
      edit: 'Edit search engine listing',
      empty:
        'Add a title and description to see how this page might appear in a search engine listing',
      handle: 'URL handle',
      seoTitle: 'Page title',
      seoDescription: 'Meta description',
      count: (n: number, max: number) => `${n} of ${max} characters used`,
    },
    visibility: {
      heading: 'Visibility',
      visible: 'Visible',
      hidden: 'Hidden',
      asOf: (when: string) => `As of ${when}`,
    },
    template: {
      heading: 'Template',
      default: 'Default page',
      editContent: 'Edit content in Customize',
      /** In place of an empty Content box on a template page (audit #145). */
      inTemplate: (name: string) =>
        `This page's content comes from its theme template "${name}". Edit it in Customize.`,
      inTemplateAction: 'Edit content',
      writeHere: 'Write text here instead',
    },
  },
} as const

/**
 * Copy for the menu detail page in Shopify's layout: the name card, the inline item editor
 * (Label and Link side by side) and the link picker that opens from the Link field.
 * The rest of the menu copy (list page, tree screen-reader text) stays in `menus.ts`.
 */
export const menuEditorContent = {
  nameLabel: 'Name',
  handleLine: (handle: string) => `Handle: ${handle}`,
  itemsHeading: 'Menu items',
  addItem: 'Add menu item',
  /** "Add menu item to **Shop**": the text around the bold parent name. */
  addChild: { before: 'Add menu item to ', after: '' },
  editItem: (title: string) => `Edit ${title || 'menu item'}`,
  removeItem: (title: string) => `Remove ${title || 'menu item'}`,
  done: 'Done',
  untitled: 'Untitled item',
  /** On a closed parent whose items hold broken links. */
  nestedProblems: (n: number) => (n === 1 ? 'Broken link inside' : `${n} broken links inside`),
  editor: {
    labelLabel: 'Label',
    labelPlaceholder: 'e.g., About us',
    linkLabel: 'Link',
    linkPlaceholder: 'Search or paste link',
    labelMissing: 'Label is required',
    linkMissing: 'Link is required',
    linkBad: 'Enter a page on your store (/pages/about) or a full web address (https://…)',
  },
  saveBlocked: 'Some menu items need a label and a link before you can save',
  picker: {
    section: 'Online store',
    back: 'Back',
    results: (n: number) => (n === 1 ? '1 result' : `${n} results`),
    loading: 'Loading',
    noResults: 'No results',
    pasteLink: (url: string) => `Link to ${url}`,
    clear: 'Clear link',
    categories: {
      home: 'Home page',
      search: 'Search',
      collections: 'Collections',
      products: 'Products',
      pages: 'Pages',
      blogs: 'Blogs',
      articles: 'Blog posts',
      policies: 'Policies',
    },
    allCollections: 'All collections',
  },
} as const

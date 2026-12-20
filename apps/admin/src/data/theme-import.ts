import { siteConfig } from '@commerce/config/site'
import type { ImportStatus, ReportReason, SwapKey } from '@commerce/core/theme-import'

/** Copy for uploading a theme zip (Shopify's or ours), its import report and what it still needs. */
export const themeImportContent = {
  button: 'Import Shopify theme',
  badge: 'Imported',
  reportLink: 'Import report',
  /** The Add popover's group of the imported theme's own sections. */
  addPanel: {
    title: 'Imported from Shopify',
    added: (name: string) => `${name} added`,
  },
  /** The inspector of an imported section (Figma 698:92941). */
  inspector: {
    title: 'Imported from Shopify · Liquid',
    body: 'Its settings come from the section’s schema. Add, hide and reorder its blocks in Layers; change its markup in code.',
    openCode: 'Open in Edit code',
    /** On a block or section that lists the store's policies (`shop.policies`, #1486). */
    policies:
      'These links are the policies you publish in Settings › Policies (refund, privacy, terms, shipping, contact). None published, none show.',
    openPolicies: 'Open Policies',
  },
  dialog: {
    title: 'Import your Shopify theme',
    body: 'Your theme comes over as a new theme here. It looks the same, and it runs on our cart, checkout, search and accounts. Your live theme does not change.',
    licenceTitle: 'Only upload a theme you own',
    licence:
      'Only upload themes you own or have the rights to. Themes bought from Shopify’s Theme Store are usually licensed for Shopify only.',
    licenceConfirm: 'I own this theme, or I have the rights to use it here',
    howTo:
      'In Shopify, open Online Store, then Themes. Click the three dots next to your theme and choose Download theme file. Shopify emails you a zip file. Upload that zip here.',
    file: 'Theme zip file',
    fileHint: 'The .zip file from Shopify, up to 50 MB',
    choose: 'Choose zip file',
    change: 'Choose a different file',
    host: 'Your Shopify store address (optional)',
    hostHint:
      'Filled in from your connected Shopify store, so you can leave it empty. Pictures and videos you already imported are reused. Type an address (like waimers.in) only to use a different store.',
    hostPlaceholder: 'yourstore.myshopify.com',
    cancel: 'Cancel',
    confirm: 'Import theme',
    importing: 'Importing your theme. This can take a minute…',
    done: (name: string) => `${name} is ready. Here is what we did with each part.`,
    failed: 'We could not import this theme. Check the file and try again.',
    tooLarge: 'This file is larger than 50 MB. Upload only the theme zip.',
    notZip: 'Choose a theme .zip file.',
  },
  screen: {
    title: 'Upload theme',
    subtitle: `Upload a theme zip from Shopify, or one you downloaded from a ${siteConfig.brand.name} store`,
    back: 'Themes',
    drop: 'Drop your theme .zip here',
    dropBody: `A Shopify theme keeps its exact look. Cart, checkout, accounts and apps are swapped for ${siteConfig.brand.name}’s own, and you get a plain-words report of what changed.`,
    limits: 'Up to 50 MB · .zip',
    /** Shown once a zip from Download theme file is chosen. */
    ours: 'This is a theme downloaded from a store here. It comes in as a new theme in your library, with its pages, settings and files as they were.',
    confirm: 'Upload theme',
    uploading: 'Uploading your theme',
    uploadingBody: 'This usually takes a few seconds. Stay on this page.',
    uploaded: (name: string) => `${name} is in your theme library`,
    bullets: [
      'Your Shopify store is never touched. We only read the zip you give us.',
      'Sections, blocks and settings are kept, so you can keep editing them.',
    ],
    workingTitle: 'Importing your theme',
    workingSubtitle: 'This takes about a minute. Stay on this page.',
    progress: 'Import progress',
    steps: [
      'Read the theme files',
      'Copied pictures into Files',
      'Matching sections to our features',
      'Cart, checkout, search and accounts',
      'Building your report',
    ],
    failedSubtitle: 'We could not read this file',
    failedTitle: 'This import did not finish',
    chooseAnother: 'Choose another file',
  },
  editor: {
    settingsIntro:
      'Your Shopify theme’s own settings: logo and favicon, colours, fonts, cart and more. Changes show on the canvas; Save keeps them.',
    noSettings: 'This theme has no settings of its own. Change its sections on the left.',
    report: 'See the import report',
    summaryEmpty: 'Nothing set',
    schemes: (count: number) => (count === 1 ? '1 colour scheme' : `${count} colour schemes`),
    scheme: (name: string) => `Colour scheme: ${name}`,
  },
  /** After uploading a theme made here: what it uses that this store does not have. */
  uploaded: {
    title: 'Theme uploaded',
    subtitle: (theme: string) =>
      `${theme} is in your theme library. Your live theme did not change.`,
    heading: 'Before you publish',
    none: 'Nothing to do. This store has everything the theme uses.',
    menus: (list: string) =>
      `Add these menus in Content, then Menus, with the same handle: ${list}`,
    collections: (list: string) => `These collections are not in this store yet: ${list}`,
    products: (list: string) => `These products are not in this store yet: ${list}`,
    blogs: (list: string) => `These blogs are not in this store yet: ${list}`,
    pages: (list: string) => `The theme links to pages this store does not have yet: ${list}`,
    templates: (list: string) =>
      `Nothing uses these templates yet. Open the page, product or collection and pick the template under Theme template: ${list}`,
    apps: (list: string) => `The theme uses these apps. Install them in Apps: ${list}`,
    sources: (list: string) => `These connected settings have nothing to show here: ${list}`,
    brokenMedia: (n: number) =>
      `${n === 1 ? '1 picture or video does' : `${n} pictures and videos do`} not load here. Upload them in Files and pick them again in Customize:`,
    mediaElsewhere: (n: number) =>
      `${n === 1 ? '1 picture or video loads' : `${n} pictures and videos load`} from the store the theme came from. If that store removes them, they stop showing here. To keep them, upload them in Files and pick them in Customize:`,
    loadFailed: 'Could not check this theme',
  },
  report: {
    title: 'Import report',
    back: 'Themes',
    subtitle: (theme: string, file: string) => `${theme}, imported from ${file}`,
    customize: 'Customize theme',
    preview: 'Preview',
    intro:
      'Your theme keeps its look. Everything a shopper does (adding to cart, paying, searching, signing in) runs on this store’s own features. Here is each part of your theme and what happens to it.',
    onPages: 'On the pages that use your theme’s sections',
    wholeTheme: 'All sections in the theme',
    status: {
      imported: { label: 'Imported exactly', help: 'Looks and works the same.' },
      replaced: { label: 'Runs on our features', help: 'Same look; what it does runs here.' },
      unavailable: {
        label: 'Not available yet',
        help: 'The look is kept; one part has no match here yet.',
      },
      unsupported: {
        label: 'Could not import',
        help: 'Its code uses something we cannot read yet.',
      },
    } satisfies Record<ImportStatus, { label: string; help: string }>,
    sectionsHeading: 'Sections',
    sectionsBody: 'Sections on your imported pages come first.',
    columns: { section: 'Section', status: 'Result', why: 'What runs it now', usedIn: 'Used on' },
    usedIn: { home: 'Home', header: 'Header', footer: 'Footer' } as Record<string, string>,
    notPlaced: 'Not on a page yet',
    exact: 'Your theme’s own code',
    reasons: {
      cart_add: 'Add to cart puts the item in our cart',
      cart_drawer: 'The cart drawer opens our cart page',
      checkout: 'Checkout is ours (payments, COD, GST)',
      predictive_search: 'Search opens our search page',
      customer_accounts: 'Sign in and accounts are ours',
      newsletter: 'Signups join your subscriber list',
      contact: 'The contact form cannot send yet',
      app_blocks: 'Shopify app blocks are left out',
      metafields: 'Metafields and metaobjects read from your extra fields and content types',
      fonts: 'Fonts load from Google Fonts',
      hosted_images: 'Pictures copied into Files',
      payment_icons: 'Simple payment marks',
      localization: 'Lists your markets; prices stay in rupees for now',
      recommendations: 'Recommendations are empty for now',
      preorder: 'Pre-order uses our built-in pre-order',
      app_data:
        'Reads review data (Judge.me); it shows your reviews once the Reviews app is installed',
      main_template:
        'Our own version of this part (product details, collection grid, page text), among your theme’s sections',
      parse_error: 'Its code uses something we cannot read yet',
    } satisfies Record<ReportReason, string>,
    swapsHeading: 'What Shopify used, and what runs here instead',
    swapColumns: { shopify: 'On Shopify', ours: 'Here' },
    swaps: {
      cart_add: {
        shopify: 'Add to cart buttons',
        ours: 'Our cart. The shopper lands on the cart page.',
      },
      cart_drawer: { shopify: 'Cart drawer', ours: 'Our cart page. The drawer keeps its look.' },
      checkout: {
        shopify: 'Shopify checkout',
        ours: 'Our checkout with your payment methods, COD rules and GST invoices.',
      },
      predictive_search: {
        shopify: 'Instant search suggestions',
        ours: 'Our search page. The search box keeps its look.',
      },
      customer_accounts: {
        shopify: 'Customer accounts',
        ours: 'Our account pages, with sign in by one-time code.',
      },
      newsletter: {
        shopify: 'Newsletter signup',
        ours: 'Your subscriber list, with a confirm email.',
      },
      contact: {
        shopify: 'Contact form',
        ours: 'Not available yet. Show your email or WhatsApp number instead.',
      },
      app_blocks: {
        shopify: 'Shopify apps (Judge.me, Klaviyo…)',
        ours: 'Our apps where one exists (Reviews, Back in stock, EMI).',
      },
      metafields: {
        shopify: 'Metafields and metaobjects',
        ours: 'Read from your extra fields (products and collections) and content types. The Shopify importer copies them over.',
      },
      fonts: { shopify: 'Shopify fonts', ours: 'The same fonts from Google Fonts.' },
      hosted_images: { shopify: 'Pictures in Shopify Files', ours: 'Copied into your Files.' },
      payment_icons: { shopify: 'Payment icons', ours: 'Simple marks for your payment methods.' },
      localization: {
        shopify: 'Country and currency picker',
        ours: 'Lists every country you sell to and switches market and language. Prices stay in rupees for now.',
      },
      recommendations: {
        shopify: 'Product recommendations',
        ours: 'Empty for now. Our Related products section can take its place.',
      },
      preorder: { shopify: 'Pre-order apps', ours: 'Our built-in pre-order.' },
      app_data: {
        shopify: 'Data from Shopify apps (Judge.me reviews…)',
        ours: 'Our Reviews app. Install it and import your Judge.me reviews; stars and review sections then show them.',
      },
    } satisfies Record<SwapKey, { shopify: string; ours: string }>,
    pagesHeading: 'Pages',
    pagesBody:
      'Your home, product, collection and other pages use your theme’s sections; the part shoppers buy from runs on ours. Cart, search, blog and account pages use our pages, inside your theme’s header and footer.',
    /** An alternate template, e.g. "Pages: about". */
    alternate: (page: string, suffix: string) => `${page}: ${suffix}`,
    pages: { imported: 'Your theme’s sections', ours: 'Our page, your header and footer' },
    pageNames: {
      index: 'Home page',
      product: 'Product pages',
      collection: 'Collection pages',
      'list-collections': 'All collections',
      page: 'Pages',
      blog: 'Blog',
      article: 'Blog posts',
      cart: 'Cart',
      search: 'Search',
      '404': 'Page not found',
      password: 'Password page',
      gift_card: 'Gift card',
    } as Record<string, string>,
    todoHeading: 'Before you publish',
    todoNone: 'Nothing to do. Your theme has everything it needs.',
    missing: {
      menus: (list: string) =>
        `Add these menus in Content, then Menus (or import them with the Shopify importer): ${list}`,
      collections: (list: string) => `These collections are not in your store yet: ${list}`,
      products: (list: string) => `These products are not in your store yet: ${list}`,
      blogs: (list: string) => `These blogs are not in your store yet: ${list}`,
    },
    images: {
      copied: (n: number) =>
        n === 1 ? '1 picture copied into Files.' : `${n} pictures copied into Files.`,
      videosCopied: (n: number) =>
        n === 1 ? '1 video copied into Files.' : `${n} videos copied into Files.`,
      failed: (n: number) =>
        n === 1
          ? '1 picture could not be copied. Upload it in Files and pick it in Customize.'
          : `${n} pictures could not be copied. Upload them in Files and pick them in Customize.`,
      noHost: (n: number) =>
        `${n === 1 ? '1 picture was' : `${n} pictures were`} not copied because no Shopify store address was given. Import again with the address, or upload them in Files.`,
      videos: (n: number) =>
        `${n === 1 ? '1 video lives' : `${n} videos live`} in your Shopify Files and cannot be copied. Upload them in Files, then pick them in the slides that used them.`,
    },
    notFound: 'This theme was not imported from Shopify.',
    loadFailed: 'Could not load the import report',
  },
}

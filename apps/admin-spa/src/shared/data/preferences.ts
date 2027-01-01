import { PREFERENCE_LIMITS } from '@commerce/core/preferences'

/** Copy for Online Store › Preferences, in Shopify's order and words where Shopify has them. */
export const preferencesContent = {
  title: 'Preferences',
  /** The slim bar: "‹ Online Store / Preferences". */
  section: 'Online Store',
  unsaved: 'Unsaved preferences',
  save: 'Save',
  discard: 'Discard',
  saved: 'Preferences saved',
  failed: 'Could not save preferences',
  loadFailed: 'Could not load preferences',
  seo: {
    /** Shopify's one card for the share picture, home page title and description. */
    heading: 'Social sharing image and SEO',
    title: 'Home page title',
    titleHelp: 'Leave blank to use your store name.',
    description: 'Meta description',
    descriptionPlaceholder: 'Enter a description to be shown on search engines like Google',
    count: (n: number, max: number) => `${n} of ${max} characters used`,
  },
  social: {
    pick: 'Add image',
    placeholderHint: 'Recommended: 1200 × 628 px',
    change: 'Change',
    remove: 'Remove',
    dialog: 'Choose a social sharing image',
    empty: 'No images yet. Upload some under Content › Files.',
    alt: 'Image description',
    altHelp: 'Read aloud by screen readers when the image is shared.',
  },
  password: {
    heading: 'Store access',
    enabled: 'Private mode',
    enabledHelp: 'Displays a landing page that requires a password to enter your store',
    password: 'Password',
    passwordHelp: `At least ${PREFERENCE_LIMITS.passwordMin} characters. Changing it signs every visitor out.`,
    message: 'Message to your visitors',
    messageHelp: 'Shown on the password page, e.g. "Opening soon".',
  },
  indexing: {
    search: 'Let search engines index my store',
    searchHelp:
      'Turn off while you set up or test. Pages carry a noindex tag and robots.txt asks crawlers to stay out; pages already listed drop out over the following weeks.',
    ai: 'Let AI crawlers read my store',
    aiHelp:
      'ChatGPT, Claude, Gemini, Perplexity and others use your catalogue to answer shoppers. Turning this off blocks them in robots.txt and hides llms.txt.',
    aiNeedsSearch: 'Follows search engine indexing while that is off.',
    locked:
      'Your store is password protected, so search engines and AI crawlers are kept out until you remove the password.',
  },
  delivery: {
    heading: 'Storefront speed (beta)',
    body: 'For a theme imported from Shopify. Your home page and content pages go out as the theme’s own HTML, without the app code our storefront adds, so they open faster. Product, collection, cart and checkout pages are not changed yet.',
    plainHtml: 'Send pages as plain HTML',
    plainHtmlHelp:
      'Turn off at any time to go back; the change reaches every page within a minute. Pages that use one of our own sections stay as they are.',
  },
  verification: {
    heading: 'Site verification',
    body: 'Prove you own this store to search consoles and ad platforms. Paste the code, or the whole meta tag they give you.',
    google: 'Google Search Console',
    bing: 'Bing Webmaster Tools',
    meta: 'Meta domain verification',
    pinterest: 'Pinterest',
    googleHelp: 'HTML tag method. Needed for Search Console and Google Merchant Center.',
    bingHelp: 'Or import your site from Google Search Console inside Bing.',
    metaHelp: 'Business settings › Brand safety › Domains. Lets your Meta ads track purchases.',
    pinterestHelp: 'Claim your website to get analytics on Pins from your store.',
    placeholder: 'Paste the code or the meta tag',
  },
  spam: {
    heading: 'Spam protection',
    body: 'Always on. Contact and review forms carry a hidden trap field that bots fill in, and contact, newsletter, review and sign-in forms limit how often one visitor can post. Shopper sign-in uses one-time codes and links, so there are no passwords to guess.',
  },
  related: {
    heading: 'More storefront settings',
    body: 'These live elsewhere in your admin.',
    favicon: {
      title: 'Favicon and logo',
      body: 'The small icon in browser tabs and bookmarks. Set it in your theme, under Theme settings › Logo.',
      link: 'Open themes',
    },
    redirects: {
      title: 'URL redirects',
      body: 'Send old links, such as ones from your previous platform, to the right page.',
      link: 'Manage redirects',
    },
    domains: {
      title: 'Domains',
      body: 'Connect your own domain and choose the main address shoppers see.',
      link: 'Manage domains',
    },
  },
  privacy: {
    heading: 'Cookie consent',
    body: 'The cookie banner now lives in Settings, Privacy & data requests. Shoppers are always asked before analytics or marketing tags load.',
    link: 'Open cookie banner settings',
  },
  tracking: {
    heading: 'Analytics and marketing',
    body: 'Tags load only after the visitor agrees to that category in the cookie banner.',
    ga4: 'Google Analytics 4 measurement ID',
    ga4Placeholder: 'G-XXXXXXXXXX',
    gtm: 'Google Tag Manager container ID',
    gtmPlaceholder: 'GTM-XXXXXXX',
    metaPixel: 'Meta pixel ID',
    metaPixelPlaceholder: '123456789012345',
    metaPixelMoved: 'Moved to the Pixels app: several pixels, Conversions API and an event log.',
    metaPixelLink: 'Open Pixels',
    googleAds: 'Google Ads tag ID',
    googleAdsPlaceholder: 'AW-123456789',
    analytics: 'Analytics',
    marketing: 'Marketing',
  },
} as const

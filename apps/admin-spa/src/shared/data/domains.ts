import { siteConfig } from '@commerce/config/site'

/** Copy for Settings → Domains. */
export const domainsContent = {
  title: 'Domains',
  intro:
    'The addresses your online store answers on. Shoppers on any other domain are sent to your primary one.',
  connect: 'Connect existing',
  primary: {
    heading: 'Primary domain',
    body: 'Shoppers see this domain in the address bar, in emails and in search results.',
    none: 'No primary domain is live yet.',
    change: 'Change primary domain',
  },
  list: {
    heading: 'All domains',
    columns: { domain: 'Domain', status: 'Status', traffic: 'Traffic' },
    actions: (host: string) => `Actions for ${host}`,
    preview: 'Preview domain',
    details: 'Domain details',
    redirectsTo: (primary: string) => `Redirects to ${primary}`,
    platform: 'Included with your store',
    manage: 'Manage',
    redirects: 'Redirects to primary',
    serves: 'Serves the store',
    isPrimary: 'Primary',
    addRecords: 'Add the DNS records at your registrar to finish',
    viewRecords: 'See DNS records',
  },
  empty: {
    heading: 'Use your own domain',
    body: 'Connect a domain you already own, like yourbrand.in, so shoppers find you at your own address. You keep it with your registrar; we only need two DNS records.',
    action: 'Connect existing domain',
  },
  status: {
    connected: 'Connected',
    pending: 'Pending verification',
    failed: 'Needs attention',
    sslPending: 'SSL pending',
    sslIssuing: 'Issuing SSL',
    sslFailed: 'SSL failed',
  },
  dialog: {
    title: 'Connect existing domain',
    body: 'Enter a domain you own. You add the DNS records at your registrar (GoDaddy, Hostinger, BigRock, Cloudflare) on the next screen.',
    label: 'Domain',
    placeholder: 'example.com, shop.example.com',
    twin: (twin: string) => `Also connect ${twin} and send its visitors here`,
    cancel: 'Cancel',
    submit: 'Next',
    connected: (host: string) => `${host} added. Add the DNS records to finish connecting.`,
    failed: 'Could not connect that domain',
  },
  detail: {
    back: 'Domains',
    view: 'View',
    settingsMenu: 'Domain settings',
    platformMeta: 'Included with your store',
    addedOn: (date: string) => `Added on ${date}`,
    checks: {
      dnsDone: 'DNS records are pointing to your store',
      dnsPending: 'Add these DNS records at your domain registrar',
      dnsFailed: 'DNS records do not match yet',
      liveDone: 'Domain is live',
      livePending: 'Waiting for the domain to go live',
      sslDone: 'SSL certificate provisioned for secure connections',
      sslPending: 'Getting the SSL certificate',
      sslFailed: 'SSL certificate needs attention',
      showRecords: 'Show DNS records',
    },
    target: {
      heading: 'Domain target and type',
      help: 'Where this domain leads, and how it behaves next to your primary domain.',
      target: 'Target',
      onlineStore: 'Online store',
      type: 'Type',
      primary: 'Primary domain',
      redirecting: 'Redirecting domain',
      alias: 'Alias domain',
      change: 'Change',
    },
    typeDialog: {
      title: (host: string) => `Change domain type for ${host}`,
      primaryHelp: 'Shown in the address bar when visitors browse your online store.',
      current: '(Current)',
      redirectHelp: (primary: string | null) =>
        primary
          ? `Sends visitors to ${primary}, keeping the page they asked for.`
          : 'Sends visitors to the primary domain, keeping the page they asked for.',
      aliasHelp:
        "Shows your online store but doesn't redirect or change the address bar. Two addresses with the same pages can hurt search ranking.",
      submit: 'Change domain type',
      cancel: 'Cancel',
    },
    records: {
      heading: 'DNS records',
      body: 'Sign in to your domain registrar and add these records. Changes usually take a few minutes, sometimes up to 48 hours.',
      columns: { type: 'Type', name: 'Name', value: 'Value' },
      routing: 'Points the domain at your store',
      verification: 'Proves you own the domain',
      found: 'Found at your registrar',
      noneFound: 'We have not seen these records yet.',
    },
    verification: {
      heading: 'Connection',
      pending:
        'Waiting for the DNS records. We check every few minutes, and this page refreshes on its own.',
      failed: 'The records we found do not match. Fix them at your registrar, then verify again.',
      connected: 'This domain points at your store.',
      checked: (when: string) => `Last checked ${when}`,
      never: 'Not checked yet',
      verify: 'Verify connection',
      verifying: 'Checking',
      verified: 'Domain connected',
      stillPending: 'Records not found yet. We will keep checking.',
    },
    ssl: {
      heading: 'SSL certificate',
      pending: 'A free certificate is issued as soon as the domain is connected.',
      active: 'Secured with a free SSL certificate. Shoppers see the padlock.',
      failed: 'The certificate could not be issued. Check the DNS records, then verify again.',
    },
    traffic: {
      heading: 'Traffic',
      redirectLabel: 'Redirect to primary domain',
      redirectHelp: (primary: string | null) =>
        primary
          ? `Visitors to this domain are sent to ${primary}, keeping the page they asked for.`
          : 'Visitors are sent to the primary domain, keeping the page they asked for.',
      primaryHelp: 'This is your primary domain. Other domains that redirect send visitors here.',
      saved: 'Traffic setting saved',
      unsaved: 'Unsaved changes',
      save: 'Save',
      discard: 'Discard',
    },
    makePrimary: 'Set as primary',
    madePrimary: (host: string) => `${host} is now your primary domain`,
    primaryHelpShort: 'Make this the address shoppers land on and see in search results.',
    primaryBlocked: 'Available once the domain is connected and its SSL certificate is active.',
    remove: 'Remove domain',
    removeTitle: (host: string) => `Remove ${host}?`,
    removeBody:
      'The domain stops showing your store straight away. You can connect it again later; you will need the same DNS records.',
    removeConfirm: 'Remove',
    removeCancel: 'Cancel',
    removed: (host: string) => `${host} removed`,
    platformNote: 'This domain comes with your store and cannot be removed.',
    primaryNote: 'Choose another primary domain before removing this one.',
  },
  errors: {
    load: 'Could not load domains',
    action: 'Something went wrong. Try again.',
  },
} as const

/**
 * The security-certificate step after a domain is connected: we add the domain to our
 * server, then the free certificate is issued. Translated in `data/hi/domains.ts`.
 */
export const domainCertificateContent = {
  waitingDns:
    'Waiting for DNS. This address does not point at our server yet. Add or fix its DNS record at your registrar. We keep checking on our own, or press Retry certificate once it is fixed.',
  failed:
    'The certificate could not be issued yet. DNS looks right, so we keep trying on our own. You can also try again now.',
  badgeWaitingDns: 'Waiting for DNS',
  badgeFailed: 'Certificate failed',
  retry: 'Retry certificate',
  retryBusy: 'Retrying',
  retryStarted: 'Retrying the certificate. This takes about a minute.',
  retryFailed: 'Could not retry the certificate',
  issuing: 'Getting your security certificate. This can take a few minutes.',
  retrying:
    'Getting your security certificate is taking longer than usual. We keep trying on our own. If it is not done in an hour, contact support.',
} as const

/**
 * Domains on Cloudflare for SaaS (`DOMAIN_PROVIDER=cloudflare`): another host still holding the
 * name, and an apex that only redirects. Translated in `data/hi/domains.ts`.
 */
export const domainEdgeContent = {
  badgeHeld: 'Held by another host',
  held: 'This domain is still connected to another host. Remove it from your old store or website host, wait a few minutes, then press Verify connection.',
  settling: 'We are still confirming this domain. We check every few minutes.',
  apexRedirects: (www: string) =>
    `This address only sends visitors to ${www}, keeping the page they asked for. Point ${www} at your store and make that your primary domain.`,
  apexDialog: (www: string) =>
    `We connect ${www} as well. That is the address your store runs on, and this one sends visitors there.`,
} as const

/**
 * The connect dialog's guide when the merchant types a bare domain (`brand.in`): the records the
 * apex and its www need, before the full table on the next screen. Translated in
 * `data/hi/domains.ts`.
 */
export const domainBareGuideContent = {
  heading: 'Records for a bare domain',
  body: 'Most registrars cannot point a bare domain with a CNAME, so it gets an A record and its www gets a CNAME. The ownership records are on the next screen.',
  apex: (host: string, value: string) => `${host}: A record, name @, value ${value}`,
  www: (host: string, value: string) => `${host}: CNAME record, name www, value ${value}`,
  aliasOk:
    'If your DNS host offers ALIAS or CNAME flattening for @, you can point it at the www value instead of the A record.',
  aliasNo:
    'Use the A record even if your DNS host offers ALIAS or CNAME flattening: only our own address lets the bare domain send visitors to www.',
} as const

/**
 * The domain page's status card (Shopify's banner over the checks) and its header line.
 * Translated in `data/hi/domains.ts`.
 */
export const domainStatusCardContent = {
  connected: {
    title: 'Your domain is connected',
    body: (host: string) => `Shoppers can reach your store at ${host}.`,
  },
  pending: {
    title: 'Finish connecting your domain',
    body: 'Add the DNS records at your domain registrar. We check every few minutes, and this page updates on its own.',
  },
  securing: {
    title: 'Securing your domain',
    body: 'Your DNS records are in place. We are getting the SSL certificate; this takes a few minutes.',
  },
  failed: {
    title: 'Your domain needs attention',
    body: 'Something stopped this domain from connecting. Open the check below to see what to fix.',
  },
  managedBy: (name: string) => `Managed by ${name}`,
  platform: siteConfig.brand.name,
  targetInfo: 'About domain target and type',
} as const

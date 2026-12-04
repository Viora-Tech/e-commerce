/**
 * The GST invoices app's Settings home (five cards) and its five sub-pages (owner, 4 Dec 2026).
 * The fields themselves keep their words in `gstInvoicesContent.settings.groups`. No em or en
 * dashes.
 */

export const GST_SETTINGS_SECTIONS = [
  'business',
  'design',
  'documents',
  'numbering',
  'issuing',
] as const

export type GstSettingsSection = (typeof GST_SETTINGS_SECTIONS)[number]

export const gstSettingsPagesContent = {
  home: {
    title: 'Settings',
    intro:
      'Your GST details, how the PDF looks, which documents you send and how they are numbered.',
    edit: 'Edit',
  },
  back: 'Settings',
  moreOptions: 'More options',
  fewerOptions: 'Fewer options',
  sections: {
    business: {
      title: 'Business details',
      body: 'Legal name, GSTIN, address, logo and signature.',
    },
    design: {
      title: 'Invoice design',
      body: 'Template, font, colour and paper. The preview updates as you type.',
    },
    documents: {
      title: 'Documents',
      body: 'Which documents are on, what they show, and the terms and notes printed on them. The preview updates as you type.',
    },
    numbering: {
      title: 'Numbering',
      body: 'Numbering series, the next number and HSN codes.',
    },
    issuing: {
      title: 'Issuing & exports',
      body: 'When invoices are issued, where shoppers find them, GST returns and exports.',
    },
  },
  summary: {
    noLegalName: 'Legal name not added',
    noGstin: 'No GSTIN',
    media: {
      both: 'logo and signature added',
      logo: 'logo added',
      signature: 'signature added',
      none: 'no logo or signature',
    },
    paper: (paper: string) => `${paper} paper`,
    documentsOn: (on: number, all: number) => `${on} of ${all} documents on`,
    attached: (n: number) => (n === 1 ? '1 attached to email' : `${n} attached to email`),
    textAdded: 'terms and notes added',
    noText: 'no terms or notes',
    series: (n: number) => (n === 1 ? '1 series' : `${n} series`),
    hsn: (digits: number) => `HSN ${digits} digits`,
    defaultHsn: (code: string) => `default HSN ${code}`,
    autoIssue: 'issued straight away',
    reviewFirst: 'reviewed before issuing',
    exportsLut: 'exports under LUT',
    exportsIgst: 'exports with IGST',
  },
}

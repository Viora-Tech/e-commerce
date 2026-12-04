import { siteConfig } from '@commerce/config/site'

export const legalContent = {
  breadcrumbRoot: 'Legal',
  minRead: 'min read',
  english: 'English',
  hindi: 'हिन्दी',
  hindiSoon: 'The हिन्दी version is coming soon. This page is shown in English for now.',
  languageLabel: 'Language',
  downloadPdf: 'Download PDF',
  print: 'Print',
  onThisPage: 'On this page',
  read: 'read',
  backToTop: 'Back to top',
  plainWords: 'In plain words',
  questions: {
    title: 'Questions about this policy?',
    body: `Write to ${siteConfig.contact.supportEmail}.`,
    cta: 'Contact us',
  },
}

'use client'

import { DOCUMENT_KINDS, type InvoiceSettings } from '@commerce/invoices'
import { Button } from '@commerce/ui/shadcn/button'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { appsContent } from '@/data/apps'
import { gstInvoicesContent } from '@/data/gst-invoices'
import { GST_SETTINGS_SECTIONS, gstSettingsPagesContent } from '@/data/gst-settings-pages'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { MediaRef } from './types'
import { useGstSettings } from './use-gst-settings'

type PagesCopy = typeof gstSettingsPagesContent
type GroupsCopy = typeof gstInvoicesContent.settings.groups

/** What is set now, one plain line per card ("Waimers Pvt Ltd · 06ABCDE1234F1Z5 · logo added"). */
function summaries(
  s: InvoiceSettings,
  media: { logo: MediaRef; signature: MediaRef },
  copy: PagesCopy['summary'],
  groups: GroupsCopy,
): Record<(typeof GST_SETTINGS_SECTIONS)[number], string> {
  const mediaKey =
    media.logo && media.signature
      ? 'both'
      : media.logo
        ? 'logo'
        : media.signature
          ? 'signature'
          : 'none'
  const on = DOCUMENT_KINDS.filter((k) => s.documents[k].enabled)
  const attached = on.filter(
    (k) => k !== 'credit_note' && k !== 'packing_slip' && s.documents[k].attachToEmail,
  )
  const hasText = Boolean(s.terms.trim() || s.notes.trim() || s.footer.trim())
  const line = (...parts: (string | false)[]) => parts.filter(Boolean).join(' · ')
  return {
    business: line(
      s.seller.legalName.trim() || copy.noLegalName,
      s.seller.gstin.trim() || copy.noGstin,
      copy.media[mediaKey],
    ),
    design: line(
      groups.look.templates[s.template].label,
      groups.look.fonts[s.font],
      s.accentColor,
      copy.paper(s.paper),
    ),
    documents: line(
      copy.documentsOn(on.length, DOCUMENT_KINDS.length),
      attached.length > 0 && copy.attached(attached.length),
      hasText ? copy.textAdded : copy.noText,
    ),
    numbering: line(
      copy.series(s.series.length),
      copy.hsn(s.hsnDigits),
      s.defaultHsn.trim() !== '' && copy.defaultHsn(s.defaultHsn.trim()),
    ),
    issuing: line(
      groups.issuing.issueOptions[s.issueOn],
      s.autoIssue ? copy.autoIssue : copy.reviewFirst,
      s.exportMode === 'lut' ? copy.exportsLut : copy.exportsIgst,
    ),
  }
}

/**
 * The GST invoices app's Settings home (owner, 4 Dec 2026): five separate cards, each with what
 * is set now and an Edit button that opens that group on its own page
 * (`/apps/gst-invoices/settings/<section>`).
 */
export default function SettingsHome() {
  // Hooks
  const copy = useCopy(gstSettingsPagesContent)
  const groups = useCopy(gstInvoicesContent.settings.groups)
  const apps = useCopy(appsContent)
  const { form, failed, retry } = useGstSettings()

  // Early returns
  if (failed && !form) {
    return (
      <LoadFailedState
        size="page"
        heading={apps.couldNotLoad.settings}
        failed={failed}
        onRetry={retry}
      />
    )
  }
  if (!form) return <SectionPageSkeleton />

  // Render logic
  const lines = summaries(form.settings, form, copy.summary, groups)

  return (
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <PageHeader title={copy.home.title} subtitle={copy.home.intro} />
      <div className="flex flex-col gap-4">
        {GST_SETTINGS_SECTIONS.map((section) => (
          <section
            key={section}
            aria-labelledby={`gst-settings-${section}`}
            className="flex flex-wrap items-center gap-4 rounded-[0.75rem] border border-border bg-card px-5 py-4"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 id={`gst-settings-${section}`} className="text-body font-medium text-foreground">
                {copy.sections[section].title}
              </h2>
              <p className="text-caption text-muted-foreground">{lines[section]}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              aria-label={`${copy.home.edit} ${copy.sections[section].title}`}
              render={<Link href={routes.apps.page('gst-invoices', 'settings', section)} />}
            >
              {copy.home.edit}
            </Button>
          </section>
        ))}
      </div>
    </div>
  )
}

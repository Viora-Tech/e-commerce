'use client'

import type { DocumentTemplateView } from '@commerce/core'
import { ClipboardList, ExternalLink, FileText, Package } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import PaymentsSection from '@/components/payments/payments-section'
import { documentTemplatesContent } from '@/data/document-templates'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type TemplatesListProps = {
  templates: DocumentTemplateView[]
  /** The GST invoices app is installed: it owns the tax invoice. */
  gstApp: boolean
}

const GST_SETTINGS = '/apps/gst-invoices/settings'

/** Each document's icon tile. */
const ICONS: Record<DocumentTemplateView['kind'], ReactNode> = {
  packing_slip: <Package />,
  pick_list: <ClipboardList />,
  invoice: <FileText />,
}

/** Settings › Printed documents (audit #164): the three templates, each with Edit. */
export default function TemplatesList({ templates, gstApp }: TemplatesListProps) {
  // Hooks
  const copy = useCopy(documentTemplatesContent)

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={copy.title} subtitle={copy.meta} />
      <PaymentsSection id="documents" heading={copy.listHeading}>
        {templates.map((t) => {
          const kind = copy.kinds[t.kind]
          return (
            <li key={t.kind} className="flex flex-col gap-3 px-5 py-4">
              <div className="flex flex-wrap items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4"
                >
                  {ICONS[t.kind]}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 text-body font-medium text-ink-strong">
                    {kind.name}
                    <StatusChip tone={t.custom ? 'info' : 'neutral'}>
                      {t.custom ? copy.custom : copy.standard}
                    </StatusChip>
                  </span>
                  <span className="text-caption text-muted-foreground">{kind.body}</span>
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  nativeButton={false}
                  render={<Link href={routes.settings.template(t.kind)} />}
                >
                  {copy.edit}
                </Button>
              </div>
              {t.kind === 'invoice' && gstApp ? (
                <div className="flex flex-col gap-2 rounded-lg bg-muted px-3 py-2">
                  <p className="text-body font-medium text-foreground">{copy.gstApp.title}</p>
                  <p className="text-body text-muted-foreground">{copy.gstApp.body}</p>
                  <div className="flex justify-end">
                    <Button
                      variant="outline"
                      size="sm"
                      nativeButton={false}
                      render={<Link href={GST_SETTINGS} />}
                    >
                      <ExternalLink aria-hidden="true" />
                      {copy.gstApp.open}
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          )
        })}
      </PaymentsSection>
    </div>
  )
}

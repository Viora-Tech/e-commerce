'use client'

import type { DocumentKind } from '@commerce/invoices'
import { type ReactNode, useState } from 'react'
import type { AppPageProps } from '@/apps/registry'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import PageHeader from '@/components/layout/page-header'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { appsContent } from '@/data/apps'
import { gstInvoicesContent } from '@/data/gst-invoices'
import {
  GST_SETTINGS_SECTIONS,
  type GstSettingsSection,
  gstSettingsPagesContent,
} from '@/data/gst-settings-pages'
import { useCopy } from '@/hooks/use-copy'
import { notFound } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import DocumentsGroup from './documents-group'
import IssuingGroup from './issuing-group'
import LookGroup from './look-group'
import NumberingGroup from './numbering-group'
import PdfPreview from './pdf-preview'
import SellerGroup from './seller-group'
import SplitPane from './split-pane'
import TextGroup from './text-group'
import { useGstSettings, validateSettings } from './use-gst-settings'

/** Only these two pages show the live PDF beside the form (owner, 4 Dec 2026). */
const WITH_PREVIEW: readonly GstSettingsSection[] = ['design', 'documents']

const isSection = (v: string | undefined): v is GstSettingsSection =>
  (GST_SETTINGS_SECTIONS as readonly string[]).includes(v ?? '')

/**
 * One GST invoices settings group on its own page (`/apps/gst-invoices/settings/<section>`),
 * opened from a Settings home card. Every page edits and saves the whole settings object
 * through the one save bar; Invoice design and Documents keep the live PDF preview on the
 * right, the rest are one narrow column.
 */
export default function SettingsSectionPage({ params }: AppPageProps) {
  // Hooks
  const copy = useCopy(gstSettingsPagesContent)
  const settingsCopy = useCopy(gstInvoicesContent.settings)
  const apps = useCopy(appsContent)
  const state = useGstSettings()
  const [kind, setKind] = useState<DocumentKind>('tax_invoice')

  // Early returns
  const section = params.section
  if (!isSection(section)) notFound()
  const { form } = state
  if (state.failed && !form) {
    return (
      <LoadFailedState
        size="page"
        heading={apps.couldNotLoad.settings}
        failed={state.failed}
        onRetry={state.retry}
      />
    )
  }
  if (!form) return <SectionPageSkeleton />

  // Render logic
  const group = {
    settings: form.settings,
    onChange: state.setSettings,
    errors: validateSettings(form.settings),
  }
  const fields: Record<GstSettingsSection, ReactNode> = {
    business: (
      <SellerGroup
        {...group}
        logo={form.logo}
        signature={form.signature}
        onMedia={state.setMedia}
      />
    ),
    design: <LookGroup {...group} />,
    documents: (
      <>
        <DocumentsGroup {...group} kind={kind} onKind={setKind} />
        <TextGroup {...group} />
      </>
    ),
    numbering: <NumberingGroup {...group} />,
    issuing: <IssuingGroup {...group} />,
  }
  const header = (
    <PageHeader
      title={copy.sections[section].title}
      subtitle={copy.sections[section].body}
      back={{ label: copy.back, href: routes.apps.settings('gst-invoices') }}
    />
  )

  return (
    <div className="flex flex-col gap-4">
      <SaveBar
        open={state.dirty}
        message={settingsCopy.unsaved}
        saveLabel={settingsCopy.save}
        discardLabel={settingsCopy.discard}
        onSave={state.save}
        onDiscard={state.discard}
        saving={state.busy}
      />
      {WITH_PREVIEW.includes(section) ? (
        <>
          {header}
          <SplitPane
            label={settingsCopy.previewOf}
            left={fields[section]}
            right={
              <PdfPreview
                settings={form.settings}
                kind={section === 'documents' ? kind : 'tax_invoice'}
                storeName={form.storeName}
                logoUrl={form.logo?.url ?? null}
                signatureUrl={form.signature?.url ?? null}
              />
            }
          />
        </>
      ) : (
        <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-4">
          {header}
          {fields[section]}
        </div>
      )}
    </div>
  )
}

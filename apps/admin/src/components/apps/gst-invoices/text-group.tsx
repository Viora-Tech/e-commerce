'use client'

import { gstInvoicesContent } from '@/data/gst-invoices'
import { useCopy } from '@/hooks/use-copy'
import EditorGroup from './editor-group'
import TextField from './text-field'
import type { GroupProps } from './types'

/** The printed terms, notes and footer (on the Documents settings page). */
export default function TextGroup({ settings, onChange }: GroupProps) {
  // Hooks
  const copy = useCopy(gstInvoicesContent.settings.groups.text)

  return (
    <EditorGroup title={copy.title} body={copy.body}>
      <TextField
        id="gst-terms"
        label={copy.terms}
        value={settings.terms}
        multiline
        maxLength={1000}
        onChange={(terms) => onChange({ ...settings, terms })}
      />
      <TextField
        id="gst-notes"
        label={copy.notes}
        value={settings.notes}
        multiline
        maxLength={500}
        onChange={(notes) => onChange({ ...settings, notes })}
      />
      <TextField
        id="gst-footer"
        label={copy.footer}
        value={settings.footer}
        maxLength={300}
        onChange={(footer) => onChange({ ...settings, footer })}
      />
    </EditorGroup>
  )
}

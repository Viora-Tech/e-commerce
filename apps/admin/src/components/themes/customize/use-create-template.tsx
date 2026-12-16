'use client'

import type { TemplateKind } from '@commerce/core/theme'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api-client'
import CreateTemplateDialog, { type AlternateKind } from './create-template-dialog'
import type { TemplateRef } from './template-picker'
import type { useEditorMessages } from './use-editor-messages'

type CreateTemplateArgs = {
  themeId: string
  current: TemplateRef
  alternates: { template: string; suffix: string }[]
  messages: ReturnType<typeof useEditorMessages>
  /** Edits still waiting are written first, so the copy has them. */
  flush: () => Promise<unknown>
  onCreated: (ref: TemplateRef) => void
}

/** The template picker's "Create template": its dialog and the call behind it. */
export function useCreateTemplate({
  themeId,
  current,
  alternates,
  messages,
  flush,
  onCreated,
}: CreateTemplateArgs): { open: (kind: AlternateKind) => void; dialog: ReactNode } {
  const [state, setState] = useState<'closed' | 'open' | 'busy'>('closed')
  const [kind, setKind] = useState<AlternateKind | null>(null)

  const handleCreate = async (key: TemplateKind, suffix: string, basedOn: string) => {
    setState('busy')
    try {
      await flush()
      await api.themes.templates.create({ themeId, template: key, suffix, basedOn })
      toast.success(messages.createDialog.created)
      setState('closed')
      onCreated({ key, suffix })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : messages.createDialog.failed)
      setState('open')
    }
  }

  return {
    open: (next) => {
      setKind(next)
      setState('open')
    },
    dialog:
      state === 'closed' ? null : (
        <CreateTemplateDialog
          current={current}
          initialKind={kind}
          alternates={alternates}
          busy={state === 'busy'}
          onCancel={() => {
            setState('closed')
            setKind(null)
          }}
          onCreate={handleCreate}
        />
      ),
  }
}

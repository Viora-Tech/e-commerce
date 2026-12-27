'use client'

import { lexicalToHtml } from '@commerce/blocks/lexical-html'
import type { RichTextValue } from '@commerce/richtext'
import { useRef } from 'react'
import RichTextField from '@/components/fields/rich-text-field'
import { htmlToLexical } from '@/lib/own-editor/html-lexical'

type OwnRichTextFieldProps = {
  label: string
  /** The section's saved HTML. */
  value: unknown
  onChange: (html: string) => void
}

/**
 * A section's rich text in the admin's own Lexical editor (the one product descriptions use),
 * saving HTML as the Puck editor's field does (`lib/own-editor/html-lexical.ts`). What the editor
 * sent last is handed back as it was, so the caret never jumps while typing.
 */
export default function OwnRichTextField({ label, value, onChange }: OwnRichTextFieldProps) {
  // Hooks
  const last = useRef<{ html: string; doc: RichTextValue } | null>(null)

  // Event handlers
  const handleChange = (doc: RichTextValue) => {
    const html = lexicalToHtml(doc)
    last.current = { html, doc }
    onChange(html)
  }

  // Render logic
  const html = typeof value === 'string' ? value : ''
  const doc = last.current?.html === html ? last.current.doc : htmlToLexical(html)
  return <RichTextField label={label} value={doc} onChange={handleChange} minHeight="6rem" />
}

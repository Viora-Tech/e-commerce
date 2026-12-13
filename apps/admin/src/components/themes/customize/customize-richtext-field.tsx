import type { ReactNode } from 'react'
import FieldFrame from './field-frame'

type CustomizeRichTextFieldProps = {
  field: { label?: string }
  name: string
  /**
   * The editor Puck already drew: our Lexical editor for a `custom` body field, or Puck's
   * own Tiptap editor (with its B/I/U menu) for a `richtext` field.
   */
  children: ReactNode
}

/**
 * The box matches our Input (customize-text-field): same fill, hairline, radius, shadow and focus
 * ring, in light and dark. Puck's Tiptap editor paints its own surface (`--puck-color-surface`,
 * white) and menu strip, so its field tokens are pointed at the admin theme here; the editor's own
 * border is dropped because this box draws it.
 */
const BOX = [
  'overflow-hidden rounded-[0.625rem] border border-input bg-input-surface text-foreground shadow-input',
  'transition-[border-color,box-shadow] hover:border-border-strong',
  'focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50',
  '[--puck-field-color-bg:transparent] [--puck-field-color-text:var(--foreground)]',
  '[--puck-field-border-width:0] [--puck-field-font-size:0.875rem]',
  '[--puck-field-richtext-menu-color-bg:var(--muted)] [--puck-field-richtext-menu-color-separator:var(--border)]',
  '[--puck-iconbutton-color-icon:var(--muted-foreground)] [--puck-iconbutton-color-icon-hover:var(--foreground)]',
  '[--puck-iconbutton-color-bg-hover:var(--accent)] [--puck-iconbutton-color-icon-active:var(--primary)]',
  '[--puck-iconbutton-color-icon-disabled:var(--muted-foreground)] [--puck-color-text-subtle:var(--muted-foreground)]',
  '[--puck-color-surface:transparent] [--puck-color-surface-subtle:var(--muted)] [--puck-color-surface-muted:var(--muted)]',
  '[--puck-color-border:var(--border)] [--puck-color-border-muted:var(--border)]',
].join(' ')

/**
 * Every rich text in the panel fits its words, as Shopify's: Puck's box gets no fixed height
 * (`initialHeight: 'auto'`, set in `customize-config.tsx`, replaces its inline 192px) and no
 * 128px minimum; the text area starts at two lines and grows, and past 15rem the box scrolls.
 */
const FIT =
  '[&_[class*=RichTextEditor--editor]]:min-h-0 [&_[class*=RichTextEditor--editor]]:max-h-[15rem] [&_.ProseMirror]:min-h-[2.5rem]'

/** Puck's `custom` and `richtext` field types in the right panel. Frame only. */
export default function CustomizeRichTextField({
  field,
  name,
  children,
}: CustomizeRichTextFieldProps) {
  return (
    <FieldFrame label={field.label ?? name}>
      <div className={`${BOX} ${FIT}`}>{children}</div>
    </FieldFrame>
  )
}

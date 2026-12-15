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
 * ring, in light and dark, with Puck's Tiptap editor (its menu and text) drawn inside it as one
 * control. Puck paints its own surface, border and focus outline; its field tokens are pointed at
 * the admin theme here and its own border and outline are dropped, because this box draws them.
 *
 * The text's inner padding is set outright (`--puck-field-space-*`): Puck's fallback is
 * `calc(16px - var(--puck-field-border-width))`, and with the border width at a unitless `0` that
 * calc is invalid, so the padding fell to nothing and the words touched the box's edge.
 */
const BOX = [
  'overflow-hidden rounded-[0.625rem] border border-input bg-input-surface text-foreground shadow-input',
  'transition-[border-color,box-shadow] hover:border-border-strong',
  'focus-within:border-foreground focus-within:ring-1 focus-within:ring-foreground',
  '[--puck-field-color-bg:transparent] [--puck-field-color-text:var(--foreground)]',
  '[--puck-field-border-width:0px] [--puck-field-font-size:0.875rem]',
  '[--puck-field-space-y:0.5rem] [--puck-field-space-x:0.75rem]',
  '[--puck-field-richtext-menu-color-bg:transparent] [--puck-field-richtext-menu-color-separator:var(--border)]',
  '[--puck-field-richtext-menu-space-y:0.25rem] [--puck-field-richtext-menu-space-x:0.375rem]',
  '[--puck-iconbutton-color-icon:var(--muted-foreground)] [--puck-iconbutton-color-icon-hover:var(--foreground)]',
  '[--puck-iconbutton-color-bg-hover:var(--accent)] [--puck-iconbutton-color-icon-active:var(--foreground)]',
  '[--puck-iconbutton-color-icon-disabled:var(--muted-foreground)] [--puck-color-text-subtle:var(--muted-foreground)]',
  '[--puck-color-surface:transparent] [--puck-color-surface-subtle:transparent] [--puck-color-surface-muted:var(--muted)]',
  '[--puck-color-border:var(--border)] [--puck-color-border-muted:var(--border)]',
].join(' ')

/**
 * Every rich text in the panel hugs its words, as Shopify's: Puck's box gets no fixed height
 * (`initialHeight: 'auto'`, set in `customize-config.tsx`, replaces its inline 192px), no 128px
 * minimum and no focus outline of its own; the text starts at two lines (two 1.25rem lines and
 * the 0.5rem padding above and below, as our multi-line inputs) and grows to ten (frame 58), past
 * which the box scrolls.
 */
const FIT = [
  '[&_[class*=RichTextEditor--editor]]:min-h-0 [&_[class*=RichTextEditor--editor]]:max-h-[13.5rem]',
  '[&_[class*=RichTextEditor--editor]]:outline-none!',
  '[&_.ProseMirror]:min-h-[3.5rem] [&_.ProseMirror]:text-sm [&_.ProseMirror]:leading-5',
].join(' ')

/**
 * The menu reads as the top of the same input: a hairline under it, every button the same 1.75rem
 * square, evenly spaced and centred, with a hover wash and the active mark in the accent. The row
 * fills the box, so Rewrite and ⋯ sit at its far end (frame 58).
 */
const MENU = [
  '[&_[class*=RichTextMenu-group]]:w-full',
  '[&_[class*=RichTextMenu-group]]:flex [&_[class*=RichTextMenu-group]]:items-center [&_[class*=RichTextMenu-group]]:gap-0.5',
  '[&_[class*=RichTextMenu]_button]:inline-flex [&_[class*=RichTextMenu]_button]:size-7 [&_[class*=RichTextMenu]_button]:items-center [&_[class*=RichTextMenu]_button]:justify-center',
  '[&_[class*=RichTextMenu]_button]:rounded-md [&_[class*=RichTextMenu]_button]:text-muted-foreground [&_[class*=RichTextMenu]_button]:transition-colors',
  '[&_[class*=RichTextMenu]_button:hover]:bg-accent [&_[class*=RichTextMenu]_button:hover]:text-foreground',
  '[&_[class*=RichTextMenu]_button[aria-pressed=true]]:bg-muted [&_[class*=RichTextMenu]_button[aria-pressed=true]]:text-foreground',
  '[&_[class*=RichTextMenu]_button[class*=IconButton--active]]:bg-muted [&_[class*=RichTextMenu]_button[class*=IconButton--active]]:text-foreground',
  '[&_[class*=RichTextMenu]_button_svg]:size-4',
].join(' ')

/** Puck's `custom` and `richtext` field types in the right panel. Frame only. */
export default function CustomizeRichTextField({
  field,
  name,
  children,
}: CustomizeRichTextFieldProps) {
  return (
    <FieldFrame label={field.label ?? name}>
      <div className={`${BOX} ${FIT} ${MENU}`}>{children}</div>
    </FieldFrame>
  )
}

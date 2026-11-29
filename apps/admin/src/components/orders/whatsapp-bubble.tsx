import { cn } from '@commerce/ui/lib/utils'
import { bubbleParts } from '@/lib/whatsapp-bubble'

type WhatsappBubbleProps = {
  /** The message exactly as the customer gets it (the approved template, filled in). */
  text: string
  /** A line above the bubble saying what it is. */
  caption: string
  /** The preview is reloading after an edit. */
  dimmed?: boolean
}

/**
 * One WhatsApp message as the customer sees it in their chat: a chat bubble on a chat-like
 * background, links as short blue links (the full signed link opens on click), like Shopify's
 * WhatsApp preview rather than a raw token in the text.
 */
export default function WhatsappBubble({ text, caption, dimmed = false }: WhatsappBubbleProps) {
  // Render logic
  const parts = bubbleParts(text)

  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-lg border border-border bg-muted p-4 transition-opacity',
        dimmed && 'opacity-60',
      )}
    >
      <span className="text-caption text-muted-foreground">{caption}</span>
      <p className="max-w-[28rem] whitespace-pre-wrap break-words rounded-lg rounded-tl-none bg-card p-3 text-body text-foreground shadow-sm">
        {parts.map((part, i) =>
          part.kind === 'link' ? (
            <a
              // biome-ignore lint/suspicious/noArrayIndexKey: the parts never reorder.
              key={i}
              href={part.href}
              target="_blank"
              rel="noreferrer"
              title={part.href}
              className="text-primary underline underline-offset-2"
            >
              {part.label}
            </a>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: the parts never reorder.
            <span key={i}>{part.text}</span>
          ),
        )}
      </p>
    </div>
  )
}

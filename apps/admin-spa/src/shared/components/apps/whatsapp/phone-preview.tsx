import { CheckIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { bubbleParts } from '@/lib/whatsapp-bubble'

type PhonePreviewProps = {
  /** The chat's title: the store's WhatsApp display name. */
  name: string
  /** Under the name ("Business account"). */
  subtitle: string
  /** The day chip over the messages ("Today"). */
  day: string
  /** The messages as the customer reads them, values filled in. */
  messages: string[]
  /** Under the phone, for screen readers: what the bubbles are. */
  label: string
  className?: string
}

const initialOf = (name: string) => name.trim().charAt(0).toUpperCase() || 'W'

/**
 * A WhatsApp chat on a phone, as the customer sees the store's messages: the chat header with
 * the store's name, a day chip and each message as an incoming bubble (links short and blue,
 * read ticks). Used for template and automation previews.
 */
export default function PhonePreview({
  name,
  subtitle,
  day,
  messages,
  label,
  className,
}: PhonePreviewProps) {
  return (
    <figure
      className={cn(
        'mx-auto flex w-full max-w-[18rem] flex-col overflow-hidden rounded-[2rem] border-[0.375rem] border-ink-strong bg-ink-strong shadow-sm',
        className,
      )}
      aria-label={label}
    >
      <div className="flex items-center gap-2 bg-[#075e54] px-3 py-2.5 text-white">
        <span
          aria-hidden="true"
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white/20 text-caption font-semibold"
        >
          {initialOf(name)}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-body font-semibold leading-5">{name}</span>
          <span className="truncate text-[0.6875rem] leading-4 text-white/75">{subtitle}</span>
        </span>
      </div>
      <div className="flex min-h-[22rem] flex-col gap-2 bg-[#efeae2] px-2.5 py-3">
        <span className="self-center rounded-md bg-white/80 px-2 py-0.5 text-[0.6875rem] text-muted-foreground shadow-xs">
          {day}
        </span>
        {messages.map((text) => (
          <p
            key={text}
            className="max-w-[90%] self-start whitespace-pre-wrap break-words rounded-lg rounded-tl-none bg-white px-2.5 py-1.5 text-caption leading-[1.0625rem] text-[#111b21] shadow-xs"
          >
            {bubbleParts(text).map((part, i) =>
              part.kind === 'link' ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: the parts never reorder.
                <span key={i} className="text-[#027eb5] underline underline-offset-2">
                  {part.label}
                </span>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: the parts never reorder.
                <span key={i}>{part.text}</span>
              ),
            )}
            <CheckIcon
              aria-hidden="true"
              className="ml-1 inline size-3.5 align-text-bottom text-[#53bdeb]"
            />
          </p>
        ))}
      </div>
    </figure>
  )
}

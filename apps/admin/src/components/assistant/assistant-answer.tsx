import { ExternalLink } from '@commerce/ui/icons'
import Link from '@/components/layout/link'
import { type AnswerSpan, parseAnswer } from '@/lib/ai-answer'

type AssistantAnswerProps = {
  /** Light markdown from the model, possibly half-streamed. */
  text: string
  /** Still streaming: each new word resolves out of a soft blur (Beautiful UI Streaming Text). */
  streaming?: boolean
  /** Pages the answer's numbers came from, as small chips in a row under the words. */
  links?: { href: string; label: string }[]
}

/**
 * The model's words as paragraphs and bullet lists. Plain React text: no HTML from the model.
 * Words are split into their own spans so the ones that arrive later blur in on their own;
 * words already shown keep their element and do not play again.
 */
export default function AssistantAnswer({
  text,
  streaming = false,
  links = [],
}: AssistantAnswerProps) {
  // Render logic
  const blocks = parseAnswer(text)

  return (
    <div className="flex flex-col gap-2 text-body leading-relaxed text-ink-strong">
      {blocks.map((block, i) =>
        block.type === 'p' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks are re-parsed from streamed text
          <p key={i}>
            <Spans spans={block.spans} streaming={streaming} />
          </p>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks are re-parsed from streamed text
          <ul key={i} className="list-disc space-y-1 pl-5 marker:text-muted-foreground">
            {block.items.map((item, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: list items are re-parsed from streamed text
              <li key={j}>
                <Spans spans={item} streaming={streaming} />
              </li>
            ))}
          </ul>
        ),
      )}
      {links.length ? <SourceChips links={links} /> : null}
    </div>
  )
}

function Spans({ spans, streaming }: { spans: AnswerSpan[]; streaming: boolean }) {
  return spans.map((s, i) => {
    const words = s.text.split(/(\s+)/).map((word, j) =>
      word.trim() ? (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: words keep their place as the text grows
          key={j}
          className={streaming ? 'animate-blur-in motion-reduce:animate-none' : undefined}
        >
          {word}
        </span>
      ) : (
        word
      ),
    )
    return s.bold ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: spans have no identity beyond their order
      <strong key={i} className="font-semibold text-ink-strong">
        {words}
      </strong>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: spans have no identity beyond their order
      <span key={i}>{words}</span>
    )
  })
}

/**
 * Chips linking to the admin pages behind the answer: one line each, long titles cut with an
 * ellipsis (full title on hover), wrapping to new rows with a gap.
 */
function SourceChips({ links }: { links: { href: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          title={link.label}
          className="inline-flex h-5 min-w-0 max-w-56 items-center gap-1 rounded-md bg-muted px-1.5 text-caption font-medium text-muted-foreground ring-1 ring-border transition-colors duration-150 animate-in fade-in zoom-in-95 hover:bg-secondary hover:text-foreground"
        >
          <span className="truncate">{link.label}</span>
          <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
        </Link>
      ))}
    </div>
  )
}

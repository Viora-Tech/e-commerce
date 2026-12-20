import { contractBlocks } from '@commerce/core/contracts'

type ContractTextProps = { text: string }

/** Contract text as headings and paragraphs. Plain text only: nothing in it is read as markup. */
export default function ContractText({ text }: ContractTextProps) {
  // Render logic
  return (
    <div className="flex flex-col gap-2">
      {contractBlocks(text).map((b) =>
        b.kind === 'heading' ? (
          <h3 key={b.key} className="text-body-strong text-ink-strong">
            {b.text}
          </h3>
        ) : (
          <p
            key={b.key}
            className="text-body break-words whitespace-pre-line text-muted-foreground"
          >
            {b.text}
          </p>
        ),
      )}
    </div>
  )
}

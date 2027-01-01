import {
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  type Signature,
  signaturePath,
} from '@commerce/core/contracts'

type SignatureDrawingProps = { signature: Signature; label: string }

/** A drawn signature, as one line made from its points, in the page's ink colour. */
export default function SignatureDrawing({ signature, label }: SignatureDrawingProps) {
  // Render logic
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}
      className="h-20 w-60 max-w-full text-ink-strong"
    >
      <path
        d={signaturePath(signature)}
        fill="none"
        stroke="currentColor"
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

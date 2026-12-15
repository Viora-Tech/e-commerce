import type { InputHTMLAttributes } from 'react'
import { BK, INPUT } from '../blocks-theme-styles'

type BkInputProps = InputHTMLAttributes<HTMLInputElement>

/** shadcn's Input for the storefront, on the Blocks theme's tokens. */
export default function BkInput({ className, ...props }: BkInputProps) {
  // Render logic
  return (
    <input
      data-slot="input"
      className={[INPUT, BK.focus, className].filter(Boolean).join(' ')}
      {...props}
    />
  )
}

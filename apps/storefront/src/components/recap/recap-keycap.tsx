import type { ReactNode } from 'react'
import { RECAP_LABEL } from '@/lib/recap-classes'

type RecapKeycapProps = {
  value: ReactNode
  label: ReactNode
  /** `violet`: the face fades into violet, for the last or the special tile. */
  tone?: 'plain' | 'violet'
  /** `lg`: a bigger number (the points, the "not alone" counts). */
  size?: 'md' | 'lg'
  className?: string
}

/**
 * A stat on a keyboard key (Figma "7 · Redesign samples" tiles): a dark gradient face with a 1px
 * edge, sitting on a darker base that shows 0.375rem below it.
 */
export default function RecapKeycap({
  value,
  label,
  tone = 'plain',
  size = 'md',
  className = '',
}: RecapKeycapProps) {
  return (
    <div className={`relative min-w-0 pb-1.5 ${className}`}>
      <div
        aria-hidden
        className="absolute inset-x-0 top-1.5 bottom-0 rounded-[0.625rem] bg-recap-key-base"
      />
      <div
        className={`relative flex h-full flex-col justify-between gap-3 rounded-[0.625rem] border border-recap-key-edge bg-linear-to-b from-recap-key px-3 pt-2.5 pb-3 ${tone === 'violet' ? 'to-recap-key-violet' : 'to-recap-key-low'} ${size === 'lg' ? 'min-h-[5.875rem] lg:min-h-[6.5rem]' : 'min-h-[4.875rem]'}`}
      >
        <p
          className={`wrap-break-word font-recap-display font-black italic leading-none text-recap-text ${size === 'lg' ? 'text-[2.25rem] lg:text-[2.75rem]' : 'text-[1.625rem] lg:text-[1.875rem]'}`}
        >
          {value}
        </p>
        <p className={RECAP_LABEL}>{label}</p>
      </div>
    </div>
  )
}

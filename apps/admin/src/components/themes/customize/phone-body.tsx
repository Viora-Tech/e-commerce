import type { ReactNode } from 'react'

type PhoneBodyProps = {
  children: ReactNode
}

/**
 * The phone around the mobile preview (Figma 1235:311, which replaces 685:4123): a dark rim with
 * rounded corners around the 390 px screen, the dynamic island drawn over the top of the screen
 * as on a real phone, and the phone centred in the canvas. Its rim is `PHONE_CHROME` tall in all,
 * which the layout takes off the screen's height.
 */
export const PHONE_CHROME = '1.5rem'

export default function PhoneBody({ children }: PhoneBodyProps) {
  // Render logic
  return (
    <div className="relative mx-auto flex shrink-0 flex-col self-center rounded-[3rem] bg-neutral-900 p-3 shadow-popover ring-1 ring-border">
      <span
        aria-hidden
        data-phone-island
        className="pointer-events-none absolute top-5 left-1/2 z-10 h-7 w-[6.5rem] -translate-x-1/2 rounded-full bg-black"
      />
      <div className="overflow-clip rounded-[2.25rem]">{children}</div>
    </div>
  )
}

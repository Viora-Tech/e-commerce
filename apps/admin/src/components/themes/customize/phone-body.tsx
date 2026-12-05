import type { ReactNode } from 'react'

type PhoneBodyProps = {
  children: ReactNode
}

/**
 * The phone around the mobile preview (Figma 685:4123): a dark body with rounded corners and a
 * notch strip above the 390 px screen. Its chrome is `PHONE_CHROME` tall, which the layout
 * takes off the screen's height.
 */
export const PHONE_CHROME = '4rem'

export default function PhoneBody({ children }: PhoneBodyProps) {
  // Render logic
  return (
    <div className="mx-auto flex shrink-0 flex-col self-start rounded-[2.75rem] bg-neutral-900 p-2.5 shadow-popover ring-1 ring-border">
      <div className="flex h-11 shrink-0 items-center justify-center rounded-t-[2.125rem] bg-neutral-950">
        <span aria-hidden className="h-6 w-24 rounded-full bg-black" />
      </div>
      <div className="overflow-clip rounded-b-[2.125rem]">{children}</div>
    </div>
  )
}

import type { ReactNode } from 'react'

type ReturnsActionBarProps = {
  children: ReactNode
}

/**
 * The step's main button: held to the bottom of the screen on phones (Figma "Sticky button"),
 * in the flow under the step on desktop.
 */
export default function ReturnsActionBar({ children }: ReturnsActionBarProps) {
  // Render logic
  return (
    <div className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 border-t border-ck-line bg-ck-canvas px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0">
      {children}
    </div>
  )
}

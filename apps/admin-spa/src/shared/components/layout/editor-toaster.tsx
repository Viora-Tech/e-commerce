'use client'

import { Toaster } from '@commerce/ui/shadcn/sonner'
import type { CSSProperties } from 'react'
import { installErrorToast } from '@/lib/error-toast'

// Every `toast.error` gets a short title and stays while it has a button (lib/error-toast).
installErrorToast()

/** How long a plain editor toast stays (frame 35); a failed save stays until closed. */
export const EDITOR_TOAST_MS = 3000

/**
 * The full-screen editors' toasts (Figma frame 35): one dark style at the bottom centre, just
 * above the canvas pill, gone after 3 s. An action (Undo, Try again) is an underlined link in
 * the toast; an error is red and, alone, shows its ×.
 */
export default function EditorToaster() {
  return (
    <Toaster
      position="bottom-center"
      offset="4rem"
      gap={8}
      duration={EDITOR_TOAST_MS}
      richColors={false}
      closeButton
      style={{ '--width': '22rem' } as CSSProperties}
      toastOptions={{
        classNames: {
          toast:
            '!flex !w-fit !max-w-full !mx-auto !items-center !gap-3 !rounded-lg !border-0 !bg-ink-strong !px-4 !py-2.5 !text-caption !text-background !shadow-popover data-[type=error]:!bg-[color-mix(in_oklab,var(--danger)_80%,black)]',
          title: '!font-medium',
          description: '!text-caption !text-background/75',
          icon: '!m-0 [[data-type=success]_&]:!text-success [[data-type=error]_&]:!text-background',
          actionButton:
            '!h-auto !bg-transparent !p-0 !text-caption !font-medium !text-background !underline !underline-offset-2 hover:!text-background/80',
          cancelButton: '!h-auto !bg-transparent !p-0 !text-caption !text-background/75',
          // Only an error keeps its ×; it sits last in the row, not on the corner.
          closeButton:
            '!static !order-last !size-5 !translate-none !border-0 !bg-transparent !text-background/80 hover:!text-background [[data-type=success]_&]:!hidden [[data-type=default]_&]:!hidden [[data-type=info]_&]:!hidden [[data-type=warning]_&]:!hidden',
        },
      }}
    />
  )
}

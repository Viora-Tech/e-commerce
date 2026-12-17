'use client'

import { useEffect, useState } from 'react'
import { BK } from '../blocks-theme/blocks-theme-styles'
import { FORM_SOFT } from './form-styles'

export type KitFormStatusProps = { thanks: string; error: string }

/** The line under a kit form after it was sent: thanks, or what went wrong (from the URL). */
export default function KitFormStatus({ thanks, error }: KitFormStatusProps) {
  // Hooks
  const [posted, setPosted] = useState<string | null>(null)

  useEffect(() => {
    setPosted(new URLSearchParams(window.location.search).get('form_posted'))
  }, [])

  // Early returns
  if (posted !== 'contact' && posted !== 'contact_error') return null

  return (
    <p role="status" className={`m-0 text-sm ${BK.muted} ${FORM_SOFT.status}`}>
      {posted === 'contact' ? thanks : error}
    </p>
  )
}

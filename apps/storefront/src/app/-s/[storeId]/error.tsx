'use client'

import ErrorScreen from '@/components/errors/error-screen'
import ErrorStyles from '@/components/errors/error-styles'

type StoreErrorProps = { error: unknown; retry: () => void }

/** A store page that failed: the error card inside the store's own header and footer. */
export default function StoreError({ error, retry }: StoreErrorProps) {
  return (
    <>
      <ErrorStyles />
      <ErrorScreen kind="store" error={error} retry={retry} />
    </>
  )
}

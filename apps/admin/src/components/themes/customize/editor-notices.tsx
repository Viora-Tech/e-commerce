'use client'

import type { ComponentProps } from 'react'
import type { Connection } from '@/lib/use-connection'
import ConnectionNotice from './connection-notice'
import OtherSaveNotice from './other-save-notice'

type EditorNoticesProps = ComponentProps<typeof OtherSaveNotice> & { connection: Connection }

/** The lines under the top bar: no connection (frame 91), then a save made elsewhere (frame 61). */
export default function EditorNotices({ connection, ...other }: EditorNoticesProps) {
  return (
    <>
      <ConnectionNotice connection={connection} />
      <OtherSaveNotice {...other} />
    </>
  )
}

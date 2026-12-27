import type { Metadata } from 'next'
import FileStorageView from '@/components/media/file-storage-view'
import { appRouter, call, serverContext } from '@/lib/api'

export const metadata: Metadata = { title: 'File storage' }

/** Content › Files › Storage: what the uploads take up, then where they are stored. */
export default async function Page() {
  const context = await serverContext()
  const usage = await call(appRouter.media.usage, undefined, { context })
  return <FileStorageView usage={usage} />
}

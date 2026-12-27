import type { ComponentProps } from 'react'
import PageBody from '@/components/layout/page-body'
import FilesSettings from '@/components/media/files-settings'
import StorageUsage from '@/components/media/storage-usage'

type FileStorageViewProps = {
  usage: ComponentProps<typeof StorageUsage>['usage']
}

/**
 * Content › Files › Storage: what the uploads take up, then where they are stored. Shared by the
 * Next page and the SPA route.
 */
export default function FileStorageView({ usage }: FileStorageViewProps) {
  // Render logic
  return (
    <PageBody width="narrow">
      <StorageUsage usage={usage} />
      <FilesSettings />
    </PageBody>
  )
}

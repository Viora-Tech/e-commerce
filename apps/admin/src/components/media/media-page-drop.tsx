'use client'

import { Upload } from '@commerce/ui/icons'
import { type DragEvent, type ReactNode, useRef, useState } from 'react'
import IconBadge from '@/components/layout/icon-badge'
import { TILE } from '@/components/status/tile-tone'
import { filesPageContent } from '@/data/files-page'
import { useCopy } from '@/hooks/use-copy'

type MediaPageDropProps = {
  onFiles: (files: File[]) => void
  children: ReactNode
}

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files')

/**
 * Shopify's page-wide drop zone: drag files from the computer anywhere over the Files page and
 * a dashed frame says "Drop files to upload"; letting go uploads them.
 */
export default function MediaPageDrop({ onFiles, children }: MediaPageDropProps) {
  // Hooks
  const { drop: copy } = useCopy(filesPageContent)
  const [over, setOver] = useState(false)
  /* dragenter / dragleave fire for every child; the frame hides only when the count is back to 0. */
  const depth = useRef(0)

  // Event handlers
  const handleDragEnter = (e: DragEvent) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    depth.current += 1
    setOver(true)
  }
  const handleDragOver = (e: DragEvent) => {
    if (hasFiles(e)) e.preventDefault()
  }
  const handleDragLeave = (e: DragEvent) => {
    if (!hasFiles(e)) return
    depth.current = Math.max(0, depth.current - 1)
    if (depth.current === 0) setOver(false)
  }
  const handleDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    depth.current = 0
    setOver(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length > 0) onFiles(files)
  }

  // Render logic
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target; uploads also have the Upload files button.
    <div
      className="relative flex flex-col gap-4"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {children}
      {over ? (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-primary border-dashed bg-card/90">
          <IconBadge icon={Upload} tone={TILE.media} />
          <p className="text-body font-medium text-ink-strong">{copy.title}</p>
          <p className="text-caption text-muted-foreground">{copy.hint}</p>
        </div>
      ) : null}
    </div>
  )
}

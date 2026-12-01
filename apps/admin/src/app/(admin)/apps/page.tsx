import type { Metadata } from 'next'
import InstalledApps from '@/components/apps/installed/installed-apps'

export const metadata: Metadata = { title: 'Apps' }

type Props = { searchParams: Promise<{ details?: string | string[] }> }

/** `/apps`, and `/apps?details=<id>` with one app's details open (the app frame's Manage app). */
export default async function Page({ searchParams }: Props) {
  const { details } = await searchParams
  return <InstalledApps detailsId={Array.isArray(details) ? details[0] : details} />
}
